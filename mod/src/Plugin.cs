using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using BepInEx;
using BepInEx.Configuration;
using HarmonyLib;
using Newtonsoft.Json.Linq;
using SpaceCraft;
using UnityEngine;
using UnityEngine.SceneManagement;
using WispPlanetCrafterBridge.Companion;
using WispPlanetCrafterBridge.Game;
using WispPlanetCrafterBridge.Net;
using WispPlanetCrafterBridge.Protocol;

namespace WispPlanetCrafterBridge
{
    [BepInPlugin(PluginGuid, PluginName, PluginVersion)]
    public sealed class Plugin : BaseUnityPlugin
    {
        public const string PluginGuid = "com.wisp.planetcrafter.bridge";
        public const string PluginName = "Wisp Planet Crafter Bridge";
        public const string PluginVersion = "0.2.0";

        private ConfigEntry<string> _bindAddress = null!;
        private ConfigEntry<int> _port = null!;
        private ConfigEntry<int> _backpackSize = null!;

        private Harmony? _harmony;
        private LocalWebSocketServer? _ws;
        private CompanionStore _store = null!;
        private ResourceLeaseTable _leases = null!;
        private readonly ConcurrentQueue<Action> _mainThreadQueue = new();
        private readonly Dictionary<string, CompanionAgent> _companions = new(StringComparer.Ordinal);
        private bool _closingSent;

        private void Awake()
        {
            _bindAddress = Config.Bind("Bridge", "BindAddress", BridgeProtocolConstants.DefaultHost, "Local bind IP for WebSocket bridge server");
            _port = Config.Bind("Bridge", "Port", BridgeProtocolConstants.DefaultPort, "WebSocket bridge listen port");
            _backpackSize = Config.Bind("Companion", "BackpackSize", 24, "Slot count for newly created companion inventories");

            _store = new CompanionStore(Paths.ConfigPath);
            _leases = new ResourceLeaseTable();

            ChatBridge.Initialize(payload =>
            {
                var envelope = EventEnvelope.Create("chat", payload);
                _ws?.Broadcast(BridgeJson.Serialize(envelope));
            });

            _harmony = new Harmony(PluginGuid);
            try
            {
                _harmony.PatchAll(typeof(Plugin).Assembly);
                Logger.LogInfo("Harmony patches applied.");
            }
            catch (Exception ex)
            {
                Logger.LogWarning($"Harmony patch warning: {ex.Message}");
            }

            SceneManager.sceneUnloaded += OnSceneUnloaded;
            Application.quitting += OnApplicationQuitting;

            _ws = new LocalWebSocketServer(
                _bindAddress.Value,
                _port.Value,
                BridgeProtocolConstants.WebSocketPath,
                OnWsMessage,
                OnWsClientDisconnected,
                msg => Logger.LogInfo(msg),
                msg => Logger.LogWarning(msg));

            try
            {
                _ws.Start();
            }
            catch (Exception ex)
            {
                Logger.LogError($"Failed to start WebSocket server: {ex.Message}");
            }

            Logger.LogInfo($"{PluginName} v{PluginVersion} loaded.");
        }

        private void Update()
        {
            int processed = 0;
            while (processed < 64 && _mainThreadQueue.TryDequeue(out var action))
            {
                processed++;
                try
                {
                    action();
                }
                catch (Exception ex)
                {
                    Logger.LogWarning($"Main-thread dispatch error: {ex}");
                }
            }
        }

        private void OnSceneUnloaded(Scene scene)
        {
            if (scene.name.IndexOf("Planet", StringComparison.OrdinalIgnoreCase) >= 0 || _companions.Count > 0)
            {
                BroadcastHostClosing("scene_unloaded");
                ClearAllCompanions();
            }
        }

        private void OnApplicationQuitting()
        {
            BroadcastHostClosing("game_quitting");
            ClearAllCompanions();
            _ws?.Stop();
        }

        private void OnDestroy()
        {
            SceneManager.sceneUnloaded -= OnSceneUnloaded;
            Application.quitting -= OnApplicationQuitting;
            BroadcastHostClosing("plugin_unloaded");
            ClearAllCompanions();
            _ws?.Dispose();
            _ws = null;
            _harmony?.UnpatchSelf();
            _harmony = null;
        }

        private void BroadcastHostClosing(string reason)
        {
            if (_closingSent || _ws == null) return;
            _closingSent = true;
            try
            {
                var env = EventEnvelope.Create("host_closing", new { reason });
                _ws.Broadcast(BridgeJson.Serialize(env));
            }
            catch { }
        }

        private void ClearAllCompanions()
        {
            foreach (var kv in _companions.ToList())
            {
                try
                {
                    kv.Value.StopAction("host_closing", notifyDone: false);
                    _leases.ReleaseAllForEntity(kv.Key);
                    Destroy(kv.Value.gameObject);
                }
                catch { }
            }
            _companions.Clear();
        }

        private void OnWsMessage(WebSocketClientSession session, string rawJson)
        {
            RequestEnvelope? req;
            try
            {
                req = BridgeJson.Deserialize<RequestEnvelope>(rawJson);
            }
            catch (Exception ex)
            {
                Logger.LogWarning($"Invalid JSON request: {ex.Message}");
                return;
            }

            if (req == null || string.IsNullOrWhiteSpace(req.Method))
            {
                return;
            }

            if (!string.IsNullOrWhiteSpace(req.EntityId))
            {
                session.BindEntity(req.EntityId);
            }

            _mainThreadQueue.Enqueue(() => DispatchRequest(session, req));
        }

        private void OnWsClientDisconnected(WebSocketClientSession session)
        {
            var bound = session.GetBoundEntities();
            _mainThreadQueue.Enqueue(() =>
            {
                foreach (var entityId in bound)
                {
                    if (_companions.TryGetValue(entityId, out var agent))
                    {
                        agent.StopAction("client_disconnected", notifyDone: false);
                    }
                }
            });
        }

        private void SendResponse(WebSocketClientSession session, ResponseEnvelope resp)
        {
            try
            {
                session.SendText(BridgeJson.Serialize(resp));
            }
            catch { }
        }

        private void EmitEntityEvent(string entityId, string eventName, object payload)
        {
            if (_ws == null) return;
            var env = EventEnvelope.Create(eventName, payload, entityId);
            var json = BridgeJson.Serialize(env);
            if (!_ws.SendToEntity(entityId, json))
            {
                // Fallback broadcast only for critical lifecycle events if no explicit binding matched yet.
                if (eventName == "host_closing")
                {
                    _ws.Broadcast(json);
                }
            }
        }

        private IEnumerable<ICompanionSnapshotSource> AllCompanionSources() =>
            _companions.Values.Cast<ICompanionSnapshotSource>().ToList();

        private void DispatchRequest(WebSocketClientSession session, RequestEnvelope req)
        {
            var id = req.Id ?? string.Empty;
            var entityId = req.EntityId ?? string.Empty;
            var p = req.Params ?? new JObject();

            try
            {
                switch (req.Method)
                {
                    case "hello":
                        _closingSent = false;
                        SendResponse(session, ResponseEnvelope.Success(id, new
                        {
                            protocolVersion = BridgeProtocolConstants.ProtocolVersion,
                            protocolMinor = BridgeProtocolConstants.ProtocolMinor,
                            bridgeVersion = BridgeProtocolConstants.BridgeVersion,
                            modName = PluginName,
                            gameLoaded = WorldSnapshotBuilder.IsGameWorldReady(),
                            saveName = WorldSnapshotBuilder.GetCurrentSaveName(),
                            planetId = WorldSnapshotBuilder.GetCurrentPlanet().PlanetId,
                            methods = BridgeProtocolConstants.Methods,
                            events = BridgeProtocolConstants.Events
                        }));
                        return;

                    case "spawn_companion":
                        HandleSpawnCompanion(session, req);
                        return;

                    case "despawn_companion":
                        HandleDespawnCompanion(session, req);
                        return;

                    case "query_catalog":
                    {
                        var query = p.Value<string>("query") ?? string.Empty;
                        var limit = p.Value<int?>("limit") ?? 15;
                        var unlockedOnly = p.Value<bool?>("unlockedOnly") ?? false;
                        var entries = CatalogService.QueryCatalog(query, limit, unlockedOnly);
                        SendResponse(session, ResponseEnvelope.Success(id, new { query, entries }));
                        return;
                    }

                    case "observe":
                    {
                        var radius = p.Value<float?>("radius") ?? 45f;
                        _companions.TryGetValue(entityId, out var comp);
                        var snap = WorldSnapshotBuilder.Build(comp, AllCompanionSources(), radius);
                        SendResponse(session, ResponseEnvelope.Success(id, new { snapshot = snap }));
                        return;
                    }
                }

                // All remaining methods require an active companion entity.
                if (!_companions.TryGetValue(entityId, out var agent) || agent == null)
                {
                    SendResponse(session, ResponseEnvelope.Fail(id, "companion_not_spawned", $"Companion '{entityId}' is not spawned"));
                    return;
                }

                switch (req.Method)
                {
                    case "say":
                    {
                        var text = (p.Value<string>("text") ?? string.Empty).Trim();
                        if (string.IsNullOrEmpty(text))
                        {
                            SendResponse(session, ResponseEnvelope.Fail(id, "empty_text", "say requires non-empty text"));
                            return;
                        }
                        agent.ShowSpeechBubble(text, 6f);
                        ChatBridge.InjectCompanionChat(agent.Username, text);
                        SendResponse(session, ResponseEnvelope.Success(id, new { spoken = true, text }));
                        break;
                    }

                    case "stop_action":
                    {
                        var reason = p.Value<string>("reason") ?? "stop_requested";
                        var outcome = agent.StopAction(reason, notifyDone: true);
                        SendResponse(session, ResponseEnvelope.Success(id, new { outcome }));
                        break;
                    }

                    case "move_to":
                    {
                        var posObj = p["position"] as JObject;
                        if (posObj == null)
                        {
                            SendResponse(session, ResponseEnvelope.Fail(id, "invalid_params", "move_to requires position {x,y,z}"));
                            return;
                        }
                        var target = new Vector3(
                            posObj.Value<float?>("x") ?? 0f,
                            posObj.Value<float?>("y") ?? 0f,
                            posObj.Value<float?>("z") ?? 0f);
                        var asyncMode = p.Value<bool?>("async") ?? true;
                        var res = agent.StartMoveTo(target, asyncMode, id);
                        SendResponse(session, ResponseEnvelope.Success(id, res));
                        break;
                    }

                    case "follow_player":
                    {
                        var playerName = p.Value<string>("playerName");
                        var dist = p.Value<float?>("followDistance") ?? 3.2f;
                        var res = agent.StartFollowPlayer(playerName, dist, id);
                        SendResponse(session, ResponseEnvelope.Success(id, res));
                        break;
                    }

                    case "gather_resource":
                    {
                        var itemId = p.Value<string>("itemId") ?? string.Empty;
                        if (string.IsNullOrWhiteSpace(itemId))
                        {
                            SendResponse(session, ResponseEnvelope.Fail(id, "invalid_params", "gather_resource requires itemId"));
                            return;
                        }
                        var count = p.Value<int?>("count") ?? 1;
                        var maxDist = p.Value<float?>("maxDistance") ?? 45f;
                        var res = agent.StartGatherResource(itemId, count, maxDist, id);
                        SendResponse(session, ResponseEnvelope.Success(id, res));
                        break;
                    }

                    case "transfer_storage":
                    {
                        var mode = p.Value<string>("mode") ?? "inspect";
                        var containerHandle = p.Value<string>("containerHandle");
                        var itemId = p.Value<string>("itemId");
                        var count = p.Value<int?>("count") ?? 1;
                        var result = agent.TransferStorage(mode, containerHandle, itemId, count, (ok, code, msg, data) =>
                        {
                            SendResponse(session, ok
                                ? ResponseEnvelope.Success(id, data)
                                : ResponseEnvelope.Fail(id, code, msg));
                        });
                        if (result.Code != "pending")
                        {
                            SendResponse(session, result.Ok
                                ? ResponseEnvelope.Success(id, result.Data)
                                : ResponseEnvelope.Fail(id, result.Code, result.Message));
                        }
                        break;
                    }

                    case "craft_item":
                    {
                        var itemId = p.Value<string>("itemId") ?? string.Empty;
                        var count = p.Value<int?>("count") ?? 1;
                        var result = agent.CraftItem(itemId, count, (ok, code, msg, data) =>
                        {
                            SendResponse(session, ok
                                ? ResponseEnvelope.Success(id, data)
                                : ResponseEnvelope.Fail(id, code, msg));
                        });
                        if (result.Immediate)
                        {
                            SendResponse(session, result.Ok
                                ? ResponseEnvelope.Success(id, result.Data)
                                : ResponseEnvelope.Fail(id, result.Code, result.Message));
                        }
                        break;
                    }

                    case "build_structure":
                    {
                        var itemId = p.Value<string>("itemId") ?? string.Empty;
                        Vector3? pos = null;
                        if (p["position"] is JObject posObj)
                        {
                            pos = new Vector3(
                                posObj.Value<float?>("x") ?? 0f,
                                posObj.Value<float?>("y") ?? 0f,
                                posObj.Value<float?>("z") ?? 0f);
                        }
                        var yaw = p.Value<float?>("yawDeg") ?? agent.YawDeg;
                        var snap = p.Value<bool?>("snapToFoundation") ?? true;
                        var result = agent.BuildStructure(itemId, pos, yaw, snap, (ok, code, msg, data) =>
                        {
                            SendResponse(session, ok
                                ? ResponseEnvelope.Success(id, data)
                                : ResponseEnvelope.Fail(id, code, msg));
                        });
                        if (result.Immediate)
                        {
                            SendResponse(session, result.Ok
                                ? ResponseEnvelope.Success(id, result.Data)
                                : ResponseEnvelope.Fail(id, result.Code, result.Message));
                        }
                        break;
                    }

                    case "use_item":
                    {
                        var action = p.Value<string>("action") ?? "consume";
                        var itemId = p.Value<string>("itemId");
                        var emoteIndex = p.Value<int?>("emoteIndex");
                        var result = agent.UseItem(action, itemId, emoteIndex);
                        SendResponse(session, result.Ok
                            ? ResponseEnvelope.Success(id, result.Data)
                            : ResponseEnvelope.Fail(id, result.Code, result.Message));
                        break;
                    }

                    case "capture_vision":
                    {
                        var mode = p.Value<string>("mode") ?? "first_person";
                        var width = p.Value<int?>("width") ?? 512;
                        var height = p.Value<int?>("height") ?? 288;
                        var yawOff = p.Value<float?>("yawOffsetDeg") ?? 0f;
                        var pitch = p.Value<float?>("pitchDeg") ?? 0f;
                        var result = agent.CaptureVision(mode, width, height, yawOff, pitch);
                        SendResponse(session, result.Ok
                            ? ResponseEnvelope.Success(id, result.Data)
                            : ResponseEnvelope.Fail(id, result.Code, result.Message));
                        break;
                    }

                    default:
                        SendResponse(session, ResponseEnvelope.Fail(id, "unknown_method", $"Unknown method: {req.Method}"));
                        break;
                }
            }
            catch (Exception ex)
            {
                Logger.LogError($"Dispatch error for '{req.Method}': {ex}");
                SendResponse(session, ResponseEnvelope.Fail(id, "internal_error", ex.Message));
            }
        }

        private void HandleSpawnCompanion(WebSocketClientSession session, RequestEnvelope req)
        {
            var id = req.Id ?? string.Empty;
            var entityId = req.EntityId ?? string.Empty;
            var p = req.Params ?? new JObject();

            if (!WorldSnapshotBuilder.IsGameWorldReady())
            {
                SendResponse(session, ResponseEnvelope.Fail(id, "world_not_loaded", "游戏存档尚未加载完成，请进入星球世界后再召唤伙伴"));
                return;
            }

            var username = (p.Value<string>("username") ?? entityId).Trim();
            if (string.IsNullOrEmpty(username)) username = "Companion";
            var skinIndex = p.Value<int?>("skinIndex") ?? 0;
            var survivalMode = p.Value<string>("survivalMode") ?? "assisted";
            var saveName = WorldSnapshotBuilder.GetCurrentSaveName();

            session.BindEntity(entityId);

            // Reuse if already spawned
            if (_companions.TryGetValue(entityId, out var existing) && existing != null)
            {
                existing.UpdateConfig(username, skinIndex, survivalMode);
                var reuseSnap = WorldSnapshotBuilder.Build(existing, AllCompanionSources(), 45f);
                existing.PushSnapshotNow();
                SendResponse(session, ResponseEnvelope.Success(id, new
                {
                    spawned = true,
                    reused = true,
                    entityId,
                    username = existing.Username,
                    skinIndex = existing.SkinIndex,
                    inventoryId = existing.Backpack?.GetId() ?? 0,
                    snapshot = reuseSnap
                }));
                return;
            }

            var host = WorldSnapshotBuilder.GetHostController();
            var offsetIndex = _companions.Count;
            var spawnPos = host != null
                ? host.transform.position + host.transform.forward * 2.8f + host.transform.right * (offsetIndex * 1.6f - 0.8f * (offsetIndex > 0 ? 1 : 0))
                : Vector3.zero;
            var spawnRot = host != null
                ? Quaternion.LookRotation(-host.transform.forward)
                : Quaternion.identity;

            var rig = CompanionAvatarFactory.Create(host, username, skinIndex, spawnPos, spawnRot, msg => Logger.LogWarning(msg));
            var agent = rig.Root.AddComponent<CompanionAgent>();

            void FinishSpawn(Inventory? inv)
            {
                if (inv != null)
                {
                    _store.Set(saveName, username, inv.GetId(), skinIndex);
                }

                agent.Initialize(
                    entityId,
                    username,
                    skinIndex,
                    survivalMode,
                    inv,
                    rig,
                    _leases,
                    (evtName, payload) => EmitEntityEvent(entityId, evtName, payload),
                    diedEntityId => HandleCompanionDied(diedEntityId),
                    AllCompanionSources,
                    msg => Logger.LogInfo(msg),
                    msg => Logger.LogWarning(msg));

                _companions[entityId] = agent;
                var initialSnap = WorldSnapshotBuilder.Build(agent, AllCompanionSources(), 45f);
                agent.PushSnapshotNow();

                SendResponse(session, ResponseEnvelope.Success(id, new
                {
                    spawned = true,
                    reused = false,
                    entityId,
                    username,
                    skinIndex,
                    fallbackCapsule = rig.IsFallbackCapsule,
                    inventoryId = inv?.GetId() ?? 0,
                    snapshot = initialSnap
                }));
            }

            // Try restoring persisted real Inventory
            var stored = _store.Get(saveName, username);
            if (stored != null && stored.InventoryId > 0 && InventoriesHandler.Instance != null)
            {
                var reusedInv = InventoriesHandler.Instance.GetInventoryById(stored.InventoryId);
                if (reusedInv != null)
                {
                    FinishSpawn(reusedInv);
                    return;
                }
            }

            if (InventoriesHandler.Instance != null)
            {
                var bpSize = Mathf.Clamp(_backpackSize.Value, 12, 48);
                InventoriesHandler.Instance.CreateNewInventory(bpSize, 0, 0, null, null, createdInv =>
                {
                    FinishSpawn(createdInv);
                });
            }
            else
            {
                FinishSpawn(null);
            }
        }

        private void HandleDespawnCompanion(WebSocketClientSession session, RequestEnvelope req)
        {
            var id = req.Id ?? string.Empty;
            var entityId = req.EntityId ?? string.Empty;
            var reason = req.Params?.Value<string>("reason") ?? "despawn_requested";

            if (_companions.TryGetValue(entityId, out var agent))
            {
                _companions.Remove(entityId);
                _leases.ReleaseAllForEntity(entityId);
                try
                {
                    agent.StopAction(reason, notifyDone: false);
                    Destroy(agent.gameObject);
                }
                catch { }
            }

            session.UnbindEntity(entityId);
            SendResponse(session, ResponseEnvelope.Success(id, new { despawned = true, entityId, reason }));
        }

        private void HandleCompanionDied(string entityId)
        {
            if (_companions.TryGetValue(entityId, out var agent))
            {
                _companions.Remove(entityId);
                _leases.ReleaseAllForEntity(entityId);
                try { Destroy(agent.gameObject); } catch { }
            }
        }
    }
}
