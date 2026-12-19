using System;
using System.Reflection;
using System.Text;
using HarmonyLib;
using SpaceCraft;
using Unity.Collections;
using WispPlanetCrafterBridge.Protocol;

namespace WispPlanetCrafterBridge.Game
{
    public static class ChatBridge
    {
        private static readonly MethodInfo? UiOnTextReceivedMethod =
            AccessTools.Method(typeof(UiWindowChat), "OnTextReceived", new[] { typeof(PlayerData?), typeof(string) });

        private static Action<ChatEventPayload>? _onIncomingPlayerChat;
        private static volatile bool _injecting;

        public static void Initialize(Action<ChatEventPayload> onIncomingPlayerChat)
        {
            _onIncomingPlayerChat = onIncomingPlayerChat;
        }

        public static void InjectCompanionChat(string username, string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return;

            try
            {
                UiWindowChat? chatUi = null;
                try
                {
                    var windows = Managers.GetManager<WindowsHandler>();
                    chatUi = windows?.GetWindowViaUiId(DataConfig.UiType.Chat) as UiWindowChat;
                }
                catch { }

                if (chatUi == null)
                {
                    chatUi = UnityEngine.Object.FindFirstObjectByType<UiWindowChat>(UnityEngine.FindObjectsInactive.Include);
                }

                if (chatUi == null || UiOnTextReceivedMethod == null) return;

                var fakePlayer = new PlayerData
                {
                    id = 0,
                    name = MakeFixedString32(username)
                };

                _injecting = true;
                try
                {
                    UiOnTextReceivedMethod.Invoke(chatUi, new object[] { (PlayerData?)fakePlayer, text });
                }
                finally
                {
                    _injecting = false;
                }
            }
            catch
            {
                _injecting = false;
            }
        }

        public static void HandleIncomingGameChat(ulong fromClientId, string message)
        {
            if (_injecting || string.IsNullOrWhiteSpace(message)) return;

            string senderName = "Player";
            bool isHost = false;
            try
            {
                var pm = Managers.GetManager<PlayersManager>();
                var host = pm?.GetActivePlayerController();
                if (host != null && host.id == fromClientId)
                {
                    isHost = true;
                    senderName = string.IsNullOrWhiteSpace(host.playerName) ? "Host" : host.playerName;
                }
                else
                {
                    var ctrl = pm?.GetOwnedPlayerController(fromClientId);
                    if (ctrl != null && !string.IsNullOrWhiteSpace(ctrl.playerName))
                    {
                        senderName = ctrl.playerName;
                    }
                    else if (PlayersDataManager.Instance != null)
                    {
                        var pd = PlayersDataManager.Instance.GetPlayerData(fromClientId);
                        if (pd.HasValue)
                        {
                            var n = pd.Value.name.ToString();
                            if (!string.IsNullOrWhiteSpace(n)) senderName = n;
                        }
                    }
                }
            }
            catch { }

            _onIncomingPlayerChat?.Invoke(new ChatEventPayload
            {
                SenderName = senderName,
                IsHost = isHost,
                IsCompanion = false,
                Text = message,
                SentAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        }

        private static FixedString32Bytes MakeFixedString32(string value)
        {
            var s = (value ?? "Companion").Trim();
            if (string.IsNullOrEmpty(s)) s = "Companion";

            // FixedString32Bytes holds up to 29 UTF-8 bytes safely.
            var bytes = Encoding.UTF8.GetBytes(s);
            if (bytes.Length > 29)
            {
                var sb = new StringBuilder();
                int used = 0;
                foreach (var ch in s)
                {
                    int charBytes = Encoding.UTF8.GetByteCount(new[] { ch });
                    if (used + charBytes > 29) break;
                    sb.Append(ch);
                    used += charBytes;
                }
                s = sb.ToString();
            }

            return new FixedString32Bytes(s);
        }

        [HarmonyPatch(typeof(ChatHandler), "ReceiveChatMessageClientRpc")]
        private static class ChatReceivePatch
        {
            private static void Postfix(ulong from, string message)
            {
                HandleIncomingGameChat(from, message);
            }
        }
    }
}
