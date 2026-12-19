using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace WispPlanetCrafterBridge.Net
{
    public sealed class WebSocketClientSession
    {
        public string ClientId { get; } = Guid.NewGuid().ToString("N");
        public TcpClient Tcp { get; }
        public NetworkStream Stream { get; }
        private readonly object _sendLock = new();
        private volatile bool _closed;
        private readonly ConcurrentDictionary<string, byte> _entityIds = new(StringComparer.Ordinal);

        public bool IsClosed => _closed || !Tcp.Connected;

        public WebSocketClientSession(TcpClient tcp)
        {
            Tcp = tcp;
            Stream = tcp.GetStream();
        }

        public void BindEntity(string entityId)
        {
            if (!string.IsNullOrWhiteSpace(entityId))
            {
                _entityIds[entityId] = 0;
            }
        }

        public void UnbindEntity(string entityId)
        {
            if (!string.IsNullOrWhiteSpace(entityId))
            {
                _entityIds.TryRemove(entityId, out _);
            }
        }

        public bool HasEntity(string entityId) => _entityIds.ContainsKey(entityId);

        public ICollection<string> GetBoundEntities() => new List<string>(_entityIds.Keys);

        public bool SendText(string text)
        {
            if (_closed) return false;
            var payload = Encoding.UTF8.GetBytes(text);
            return SendFrame(0x01, payload);
        }

        public bool SendPong(byte[] payload) => SendFrame(0x0A, payload);

        public void SendClose()
        {
            if (_closed) return;
            try
            {
                SendFrame(0x08, Array.Empty<byte>());
            }
            catch
            {
                // Ignore close send errors.
            }
            Close();
        }

        private bool SendFrame(byte opcode, byte[] payload)
        {
            if (_closed) return false;
            try
            {
                lock (_sendLock)
                {
                    if (_closed) return false;
                    byte firstByte = (byte)(0x80 | (opcode & 0x0F));
                    int len = payload.Length;
                    byte[] header;
                    if (len <= 125)
                    {
                        header = new byte[2];
                        header[0] = firstByte;
                        header[1] = (byte)len;
                    }
                    else if (len <= 65535)
                    {
                        header = new byte[4];
                        header[0] = firstByte;
                        header[1] = 126;
                        header[2] = (byte)((len >> 8) & 0xFF);
                        header[3] = (byte)(len & 0xFF);
                    }
                    else
                    {
                        header = new byte[10];
                        header[0] = firstByte;
                        header[1] = 127;
                        ulong ulen = (ulong)len;
                        for (int i = 0; i < 8; i++)
                        {
                            header[9 - i] = (byte)((ulen >> (i * 8)) & 0xFF);
                        }
                    }

                    Stream.Write(header, 0, header.Length);
                    if (len > 0)
                    {
                        Stream.Write(payload, 0, len);
                    }
                    Stream.Flush();
                    return true;
                }
            }
            catch
            {
                Close();
                return false;
            }
        }

        public void Close()
        {
            if (_closed) return;
            _closed = true;
            try { Stream.Close(); } catch { }
            try { Tcp.Close(); } catch { }
        }
    }

    public sealed class LocalWebSocketServer : IDisposable
    {
        private const string WsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        private const int MaxMessageBytes = 4 * 1024 * 1024;
        private const int MaxHttpHeaderBytes = 16 * 1024;

        private readonly string _bindAddress;
        private readonly int _port;
        private readonly string _expectedPath;
        private readonly Action<string> _logInfo;
        private readonly Action<string> _logWarn;
        private readonly Action<WebSocketClientSession, string> _onMessage;
        private readonly Action<WebSocketClientSession> _onClientDisconnected;

        private TcpListener? _listener;
        private CancellationTokenSource? _cts;
        private readonly ConcurrentDictionary<string, WebSocketClientSession> _clients = new(StringComparer.Ordinal);

        public int ConnectedClientCount => _clients.Count;

        public LocalWebSocketServer(
            string bindAddress,
            int port,
            string expectedPath,
            Action<WebSocketClientSession, string> onMessage,
            Action<WebSocketClientSession> onClientDisconnected,
            Action<string> logInfo,
            Action<string> logWarn)
        {
            _bindAddress = string.IsNullOrWhiteSpace(bindAddress) ? "127.0.0.1" : bindAddress.Trim();
            _port = port;
            _expectedPath = expectedPath;
            _onMessage = onMessage;
            _onClientDisconnected = onClientDisconnected;
            _logInfo = logInfo;
            _logWarn = logWarn;
        }

        public void Start()
        {
            if (_listener != null) return;
            if (!IPAddress.TryParse(_bindAddress, out var ip))
            {
                ip = IPAddress.Loopback;
            }

            _cts = new CancellationTokenSource();
            _listener = new TcpListener(ip, _port);
            _listener.Start();
            _logInfo($"WebSocket server listening on ws://{ip}:{_port}{_expectedPath}");

            var token = _cts.Token;
            Task.Run(() => AcceptLoopAsync(token), token);
        }

        public void Stop()
        {
            try { _cts?.Cancel(); } catch { }
            try { _listener?.Stop(); } catch { }
            _listener = null;

            foreach (var kv in _clients)
            {
                kv.Value.SendClose();
            }
            _clients.Clear();

            try { _cts?.Dispose(); } catch { }
            _cts = null;
        }

        public void Dispose() => Stop();

        public void Broadcast(string json)
        {
            foreach (var kv in _clients)
            {
                var client = kv.Value;
                if (!client.SendText(json))
                {
                    RemoveClient(client);
                }
            }
        }

        public bool SendToEntity(string entityId, string json)
        {
            bool sentAny = false;
            foreach (var kv in _clients)
            {
                var client = kv.Value;
                if (client.HasEntity(entityId))
                {
                    if (client.SendText(json))
                    {
                        sentAny = true;
                    }
                    else
                    {
                        RemoveClient(client);
                    }
                }
            }
            return sentAny;
        }

        public WebSocketClientSession? FindClientById(string clientId)
        {
            _clients.TryGetValue(clientId, out var c);
            return c;
        }

        private async Task AcceptLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                TcpClient? tcp = null;
                try
                {
                    if (_listener == null) break;
                    tcp = await _listener.AcceptTcpClientAsync().ConfigureAwait(false);
                    tcp.NoDelay = true;
                    _ = Task.Run(() => HandleClientAsync(tcp, ct), ct);
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch (SocketException)
                {
                    if (ct.IsCancellationRequested) break;
                }
                catch (Exception ex)
                {
                    _logWarn($"WebSocket accept error: {ex.Message}");
                    try { tcp?.Close(); } catch { }
                }
            }
        }

        private async Task HandleClientAsync(TcpClient tcp, CancellationToken ct)
        {
            var session = new WebSocketClientSession(tcp);
            try
            {
                var ok = await PerformHandshakeAsync(session.Stream, ct).ConfigureAwait(false);
                if (!ok)
                {
                    session.Close();
                    return;
                }

                _clients[session.ClientId] = session;
                _logInfo($"WebSocket client connected ({session.ClientId}), active={_clients.Count}");

                await ReadFramesLoopAsync(session, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // Shutdown
            }
            catch (IOException)
            {
                // Normal disconnect
            }
            catch (Exception ex)
            {
                _logWarn($"WebSocket client error ({session.ClientId}): {ex.Message}");
            }
            finally
            {
                RemoveClient(session);
            }
        }

        private void RemoveClient(WebSocketClientSession session)
        {
            if (_clients.TryRemove(session.ClientId, out _))
            {
                session.Close();
                _logInfo($"WebSocket client disconnected ({session.ClientId}), active={_clients.Count}");
                try
                {
                    _onClientDisconnected(session);
                }
                catch (Exception ex)
                {
                    _logWarn($"onClientDisconnected error: {ex.Message}");
                }
            }
            else
            {
                session.Close();
            }
        }

        private async Task<bool> PerformHandshakeAsync(NetworkStream stream, CancellationToken ct)
        {
            var headerBuf = new MemoryStream();
            var singleByte = new byte[1];
            int matchState = 0;

            while (headerBuf.Length < MaxHttpHeaderBytes)
            {
                int n = await stream.ReadAsync(singleByte, 0, 1, ct).ConfigureAwait(false);
                if (n <= 0) return false;
                byte b = singleByte[0];
                headerBuf.WriteByte(b);

                if (matchState == 0 && b == '\r') matchState = 1;
                else if (matchState == 1 && b == '\n') matchState = 2;
                else if (matchState == 2 && b == '\r') matchState = 3;
                else if (matchState == 3 && b == '\n') break;
                else matchState = b == '\r' ? 1 : 0;
            }

            if (headerBuf.Length >= MaxHttpHeaderBytes)
            {
                await WriteHttpErrorAsync(stream, "431 Request Header Fields Too Large", ct).ConfigureAwait(false);
                return false;
            }

            var headerText = Encoding.ASCII.GetString(headerBuf.ToArray());
            var lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
            if (lines.Length == 0) return false;

            var reqParts = lines[0].Split(' ');
            if (reqParts.Length < 2 || !string.Equals(reqParts[0], "GET", StringComparison.OrdinalIgnoreCase))
            {
                await WriteHttpErrorAsync(stream, "400 Bad Request", ct).ConfigureAwait(false);
                return false;
            }

            var rawPath = reqParts[1];
            var qIdx = rawPath.IndexOf('?');
            var pathOnly = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;
            if (!string.Equals(pathOnly, _expectedPath, StringComparison.Ordinal))
            {
                await WriteHttpErrorAsync(stream, "404 Not Found", ct).ConfigureAwait(false);
                return false;
            }

            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 1; i < lines.Length; i++)
            {
                var colon = lines[i].IndexOf(':');
                if (colon <= 0) continue;
                var key = lines[i].Substring(0, colon).Trim();
                var val = lines[i].Substring(colon + 1).Trim();
                headers[key] = val;
            }

            if (!headers.TryGetValue("Upgrade", out var upgrade) ||
                !upgrade.Contains("websocket", StringComparison.OrdinalIgnoreCase) ||
                !headers.TryGetValue("Sec-WebSocket-Key", out var wsKey) ||
                string.IsNullOrWhiteSpace(wsKey))
            {
                await WriteHttpErrorAsync(stream, "400 Bad Request", ct).ConfigureAwait(false);
                return false;
            }

            string acceptKey;
            using (var sha1 = SHA1.Create())
            {
                var hash = sha1.ComputeHash(Encoding.ASCII.GetBytes(wsKey.Trim() + WsGuid));
                acceptKey = Convert.ToBase64String(hash);
            }

            var response =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                $"Sec-WebSocket-Accept: {acceptKey}\r\n\r\n";
            var respBytes = Encoding.ASCII.GetBytes(response);
            await stream.WriteAsync(respBytes, 0, respBytes.Length, ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
            return true;
        }

        private static async Task WriteHttpErrorAsync(NetworkStream stream, string status, CancellationToken ct)
        {
            var body = Encoding.ASCII.GetBytes($"HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
            await stream.WriteAsync(body, 0, body.Length, ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
        }

        private async Task ReadFramesLoopAsync(WebSocketClientSession session, CancellationToken ct)
        {
            var stream = session.Stream;
            var hdr = new byte[2];
            MemoryStream? fragmentedText = null;

            while (!ct.IsCancellationRequested && !session.IsClosed)
            {
                if (!await ReadExactAsync(stream, hdr, 0, 2, ct).ConfigureAwait(false))
                {
                    break;
                }

                bool fin = (hdr[0] & 0x80) != 0;
                int opcode = hdr[0] & 0x0F;
                bool masked = (hdr[1] & 0x80) != 0;
                long payloadLen = hdr[1] & 0x7F;

                if (payloadLen == 126)
                {
                    var ext = new byte[2];
                    if (!await ReadExactAsync(stream, ext, 0, 2, ct).ConfigureAwait(false)) break;
                    payloadLen = (ext[0] << 8) | ext[1];
                }
                else if (payloadLen == 127)
                {
                    var ext = new byte[8];
                    if (!await ReadExactAsync(stream, ext, 0, 8, ct).ConfigureAwait(false)) break;
                    ulong ulen = 0;
                    for (int i = 0; i < 8; i++)
                    {
                        ulen = (ulen << 8) | ext[i];
                    }
                    if (ulen > MaxMessageBytes)
                    {
                        _logWarn($"WebSocket frame too large ({ulen} bytes), closing client");
                        session.SendClose();
                        break;
                    }
                    payloadLen = (long)ulen;
                }

                if (payloadLen < 0 || payloadLen > MaxMessageBytes)
                {
                    session.SendClose();
                    break;
                }

                byte[]? maskKey = null;
                if (masked)
                {
                    maskKey = new byte[4];
                    if (!await ReadExactAsync(stream, maskKey, 0, 4, ct).ConfigureAwait(false)) break;
                }

                var payload = payloadLen > 0 ? new byte[payloadLen] : Array.Empty<byte>();
                if (payloadLen > 0)
                {
                    if (!await ReadExactAsync(stream, payload, 0, (int)payloadLen, ct).ConfigureAwait(false)) break;
                    if (masked && maskKey != null)
                    {
                        for (int i = 0; i < payload.Length; i++)
                        {
                            payload[i] ^= maskKey[i & 3];
                        }
                    }
                }

                switch (opcode)
                {
                    case 0x08: // Close
                        session.SendClose();
                        return;

                    case 0x09: // Ping
                        session.SendPong(payload);
                        break;

                    case 0x0A: // Pong
                        break;

                    case 0x01: // Text
                        if (fin)
                        {
                            fragmentedText?.Dispose();
                            fragmentedText = null;
                            var text = Encoding.UTF8.GetString(payload);
                            _onMessage(session, text);
                        }
                        else
                        {
                            fragmentedText?.Dispose();
                            fragmentedText = new MemoryStream();
                            fragmentedText.Write(payload, 0, payload.Length);
                        }
                        break;

                    case 0x00: // Continuation
                        if (fragmentedText != null)
                        {
                            if (fragmentedText.Length + payload.Length > MaxMessageBytes)
                            {
                                fragmentedText.Dispose();
                                fragmentedText = null;
                                session.SendClose();
                                return;
                            }
                            fragmentedText.Write(payload, 0, payload.Length);
                            if (fin)
                            {
                                var text = Encoding.UTF8.GetString(fragmentedText.ToArray());
                                fragmentedText.Dispose();
                                fragmentedText = null;
                                _onMessage(session, text);
                            }
                        }
                        break;

                    default:
                        // Ignore binary or unknown opcodes.
                        break;
                }
            }

            fragmentedText?.Dispose();
        }

        private static async Task<bool> ReadExactAsync(NetworkStream stream, byte[] buffer, int offset, int count, CancellationToken ct)
        {
            int total = 0;
            while (total < count)
            {
                int n = await stream.ReadAsync(buffer, offset + total, count - total, ct).ConfigureAwait(false);
                if (n <= 0) return false;
                total += n;
            }
            return true;
        }
    }
}
