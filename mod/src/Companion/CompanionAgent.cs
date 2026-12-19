using System;
using System.Collections.Generic;
using System.Linq;
using SpaceCraft;
using UnityEngine;
using UnityEngine.AI;
using WispPlanetCrafterBridge.Game;
using WispPlanetCrafterBridge.Protocol;

namespace WispPlanetCrafterBridge.Companion
{
    public sealed class CompanionAgent : MonoBehaviour, ICompanionSnapshotSource
    {
        public string EntityId { get; private set; } = string.Empty;
        public string Username { get; private set; } = string.Empty;
        public int SkinIndex { get; private set; }
        public string SurvivalMode { get; private set; } = "assisted"; // "assisted" | "realistic"
        public Inventory? Backpack { get; private set; }

        public Vector3 Position => transform.position;
        public float YawDeg => WorldSnapshotBuilder.NormalizeYaw(transform.eulerAngles.y);

        private CompanionAvatarRig _rig = null!;
        private ResourceLeaseTable _leases = null!;
        private Action<string, object> _emitEvent = null!;
        private Action<string> _onDied = null!;
        private Func<IEnumerable<ICompanionSnapshotSource>> _getAllCompanions = null!;
        private Action<string> _logInfo = null!;
        private Action<string> _logWarn = null!;

        // Vitals state
        private float _oxygen = 100f;
        private float _maxOxygen = 100f;
        private float _thirst = 100f;
        private float _maxThirst = 100f;
        private float _health = 100f;
        private float _maxHealth = 100f;
        private float _damages;
        private float _maxDamages = 100f;
        private string _damagesType = "none";
        private bool _inHabitat;
        private bool _inWater;
        private bool _onGround = true;
        private bool _autoShelterActive;
        private bool _isDead;

        // Timers
        private float _snapshotTimer;
        private float _vitalsTimer;
        private float _doorTimer;
        private float _bubbleHideAt = -1f;
        private float _alertCooldownOxygen;
        private float _alertCooldownThirst;
        private float _alertCooldownHealth;
        private float _alertCooldownDamage;

        // Movement & navigation
        private const float MoveSpeed = 5.4f;
        private const float SwimSpeed = 3.8f;
        private const float GlideSpeed = 7.2f;
        private const float ArrivalRadius = 1.6f;
        private const float GatherInteractRadius = 3.5f;

        private NavMeshPath? _navPath;
        private int _navCornerIndex;
        private float _navRepathTimer;
        private Vector3 _lastProgressPos;
        private float _stuckTimer;
        private bool _isJetpacking;
        private bool _isSwimming;

        // Active action state
        private ActiveTask? _activeTask;
        private ActiveTask? _suspendedTaskForShelter;

        private sealed class ActiveTask
        {
            public string ActionId { get; set; } = string.Empty;
            public string Method { get; set; } = string.Empty; // move_to | follow_player | gather_resource
            public string Label { get; set; } = string.Empty;
            public Vector3 TargetPos { get; set; }
            public string? FollowPlayerName { get; set; }
            public float FollowDistance { get; set; } = 3.2f;
            public string? GatherItemId { get; set; }
            public string? GatherResolvedId { get; set; }
            public int GatherTargetCount { get; set; } = 1;
            public int GatherPickedUp { get; set; }
            public float GatherMaxDistance { get; set; } = 45f;
            public string? CurrentLeaseHandle { get; set; }
            public GameObject? CurrentGatherGo { get; set; }
            public bool CurrentGatherIsMinable { get; set; }
            public float GatherAnimUntil { get; set; }
            public bool GatherInFlight { get; set; }
            public bool IsAutoShelter { get; set; }
        }

        public void Initialize(
            string entityId,
            string username,
            int skinIndex,
            string survivalMode,
            Inventory? backpack,
            CompanionAvatarRig rig,
            ResourceLeaseTable leases,
            Action<string, object> emitEvent,
            Action<string> onDied,
            Func<IEnumerable<ICompanionSnapshotSource>> getAllCompanions,
            Action<string> logInfo,
            Action<string> logWarn)
        {
            EntityId = entityId;
            Username = username;
            SkinIndex = skinIndex;
            SurvivalMode = string.Equals(survivalMode, "realistic", StringComparison.OrdinalIgnoreCase)
                ? "realistic"
                : "assisted";
            Backpack = backpack;
            _rig = rig;
            _leases = leases;
            _emitEvent = emitEvent;
            _onDied = onDied;
            _getAllCompanions = getAllCompanions;
            _logInfo = logInfo;
            _logWarn = logWarn;
            _lastProgressPos = transform.position;
        }

        public void SetInventory(Inventory inv)
        {
            Backpack = inv;
        }

        public void UpdateConfig(string username, int skinIndex, string survivalMode)
        {
            if (!string.IsNullOrWhiteSpace(username)) Username = username;
            SkinIndex = skinIndex;
            SurvivalMode = string.Equals(survivalMode, "realistic", StringComparison.OrdinalIgnoreCase)
                ? "realistic"
                : "assisted";
            if (_rig.NameText != null) _rig.NameText.text = Username;
            if (_rig.VisualEquipment != null)
            {
                try { _rig.VisualEquipment.UpdateEquipements(1, 1, (short)Mathf.Clamp(skinIndex, 0, 20)); } catch { }
            }
        }

        public VitalsDto GetVitalsDto() => new()
        {
            Oxygen = (float)Math.Round(_oxygen, 1),
            MaxOxygen = (float)Math.Round(_maxOxygen, 1),
            Thirst = (float)Math.Round(_thirst, 1),
            MaxThirst = (float)Math.Round(_maxThirst, 1),
            Health = (float)Math.Round(_health, 1),
            MaxHealth = (float)Math.Round(_maxHealth, 1),
            InHabitat = _inHabitat,
            InWater = _inWater,
            OnGround = _onGround,
            Position = Vec3Dto.FromUnity(transform.position),
            YawDeg = YawDeg,
            Damages = (float)Math.Round(_damages, 1),
            MaxDamages = (float)Math.Round(_maxDamages, 1),
            DamagesType = _damagesType,
            SkinIndex = SkinIndex,
            AutoShelterActive = _autoShelterActive
        };

        public ActiveActionDto? GetActiveActionDto()
        {
            if (_activeTask == null) return null;
            string? prog = _activeTask.Method == "gather_resource"
                ? $"{_activeTask.GatherPickedUp}/{_activeTask.GatherTargetCount}"
                : null;
            return new ActiveActionDto
            {
                Kind = _activeTask.Method,
                Label = _activeTask.Label,
                Progress = prog
            };
        }

        public void ShowSpeechBubble(string text, float durationSeconds = 6f)
        {
            if (_rig.BubbleRoot == null || _rig.BubbleText == null) return;
            _rig.BubbleText.text = text;
            _rig.BubbleRoot.SetActive(true);
            _bubbleHideAt = Time.unscaledTime + Mathf.Max(1.5f, durationSeconds);
        }

        public void PushSnapshotNow()
        {
            if (_isDead) return;
            var snap = WorldSnapshotBuilder.Build(this, _getAllCompanions());
            _emitEvent("snapshot", snap);
        }

        public string StopAction(string reason, bool notifyDone = true)
        {
            _suspendedTaskForShelter = null;
            _autoShelterActive = false;

            if (_activeTask == null)
            {
                StopMotionAnimations();
                return "no_active_action";
            }

            var stopped = _activeTask;
            _activeTask = null;
            ReleaseTaskLease(stopped);
            StopMotionAnimations();

            if (notifyDone && !stopped.IsAutoShelter)
            {
                _emitEvent("action_done", new ActionDonePayload
                {
                    Method = stopped.Method,
                    ActionId = stopped.ActionId,
                    Ok = false,
                    Reason = string.IsNullOrWhiteSpace(reason) ? "stopped" : reason,
                    Summary = $"已停止 {stopped.Label}",
                    PickedUp = stopped.Method == "gather_resource" ? stopped.GatherPickedUp : null,
                    ItemId = stopped.Method == "gather_resource" ? (stopped.GatherResolvedId ?? stopped.GatherItemId) : null
                });
            }

            return $"stopped:{stopped.Method}";
        }

        public object StartMoveTo(Vector3 target, bool asyncMode, string requestId)
        {
            StopAction("superseded", notifyDone: false);
            var actionId = $"mv_{requestId}";
            _activeTask = new ActiveTask
            {
                ActionId = actionId,
                Method = "move_to",
                Label = $"移动到 ({target.x:F0}, {target.y:F0}, {target.z:F0})",
                TargetPos = target
            };
            _navPath = null;
            _stuckTimer = 0f;
            _lastProgressPos = transform.position;

            _emitEvent("action_progress", new ActionProgressPayload
            {
                Method = "move_to",
                ActionId = actionId,
                Status = "started",
                Message = $"正在前往 ({target.x:F1}, {target.y:F1}, {target.z:F1})"
            });

            return new
            {
                accepted = true,
                status = "running",
                started = true,
                asyncMode,
                actionId,
                target = Vec3Dto.FromUnity(target)
            };
        }

        public object StartFollowPlayer(string? playerName, float followDistance, string requestId)
        {
            StopAction("superseded", notifyDone: false);
            var actionId = $"fw_{requestId}";
            var dist = Mathf.Clamp(followDistance <= 0f ? 3.2f : followDistance, 1.8f, 12f);
            _activeTask = new ActiveTask
            {
                ActionId = actionId,
                Method = "follow_player",
                Label = string.IsNullOrWhiteSpace(playerName) ? "跟随房主" : $"跟随 {playerName}",
                FollowPlayerName = playerName,
                FollowDistance = dist
            };
            _navPath = null;
            _stuckTimer = 0f;
            _lastProgressPos = transform.position;

            _emitEvent("action_progress", new ActionProgressPayload
            {
                Method = "follow_player",
                ActionId = actionId,
                Status = "started",
                Message = _activeTask.Label
            });

            return new
            {
                accepted = true,
                status = "running",
                started = true,
                actionId,
                followDistance = dist
            };
        }

        public object StartGatherResource(string itemId, int count, float maxDistance, string requestId)
        {
            var resolved = CatalogService.ResolveAlias(itemId);
            var targetGroup = CatalogService.FindGroup(resolved);
            var resolvedId = targetGroup != null ? targetGroup.GetId() : resolved;
            var targetCount = Math.Max(1, Math.Min(count <= 0 ? 1 : count, 12));
            var maxDist = Mathf.Clamp(maxDistance <= 0f ? 45f : maxDistance, 5f, 120f);

            StopAction("superseded", notifyDone: false);
            var actionId = $"gt_{requestId}";
            _activeTask = new ActiveTask
            {
                ActionId = actionId,
                Method = "gather_resource",
                Label = $"采集 {resolvedId}",
                GatherItemId = itemId,
                GatherResolvedId = resolvedId,
                GatherTargetCount = targetCount,
                GatherMaxDistance = maxDist
            };
            _navPath = null;
            _stuckTimer = 0f;
            _lastProgressPos = transform.position;

            _emitEvent("action_progress", new ActionProgressPayload
            {
                Method = "gather_resource",
                ActionId = actionId,
                Status = "started",
                Message = $"开始寻找并采集 {resolvedId} x{targetCount}",
                Progress = $"0/{targetCount}"
            });

            return new
            {
                accepted = true,
                status = "running",
                started = true,
                actionId,
                itemId = resolvedId,
                count = targetCount
            };
        }

        public (bool Ok, string Code, string Message, object? Data) TransferStorage(
            string mode,
            string? containerHandle,
            string? itemId,
            int count,
            Action<bool, string, string, object?> callback)
        {
            var m = (mode ?? "inspect").Trim().ToLowerInvariant();
            if (Backpack == null)
            {
                return (false, "no_inventory", "伙伴背包尚未初始化", null);
            }

            Inventory? container = FindContainerByHandleOrNearest(containerHandle, out var foundHandle, out var label);
            if (container == null)
            {
                return (false, "container_not_found", "附近未找到可用储物箱", null);
            }

            if (m == "inspect")
            {
                var items = WorldSnapshotBuilder.SummarizeInventory(container, 40);
                return (true, "ok", "ok", new
                {
                    mode = "inspect",
                    containerHandle = foundHandle,
                    label,
                    totalSlots = container.GetSize(),
                    usedSlots = container.GetInsideWorldObjects()?.Count ?? 0,
                    items
                });
            }

            var targetGroup = !string.IsNullOrWhiteSpace(itemId) ? CatalogService.FindGroup(itemId) : null;
            if (targetGroup == null)
            {
                return (false, "unknown_item", $"未找到物品: {itemId}", null);
            }

            int want = Math.Max(1, count <= 0 ? 1 : count);
            Inventory fromInv = m == "store" ? Backpack : container;
            Inventory toInv = m == "store" ? container : Backpack;

            var matching = fromInv.GetWorldObjectsOfGroup(targetGroup);
            if (matching == null || matching.Count == 0)
            {
                return (false, "item_missing", $"{(m == "store" ? "背包" : "箱子")}中没有 {targetGroup.GetId()}", null);
            }

            var toMove = matching.Take(want).ToList();
            int transferred = 0;
            int pending = toMove.Count;
            bool callbackFired = false;

            foreach (var wo in toMove)
            {
                if (toInv.IsFull())
                {
                    pending--;
                    continue;
                }
                InventoriesHandler.Instance.TransferItem(fromInv, toInv, wo, ok =>
                {
                    if (ok) transferred++;
                    pending--;
                    if (pending <= 0 && !callbackFired)
                    {
                        callbackFired = true;
                        callback(transferred > 0, transferred > 0 ? "ok" : "transfer_failed",
                            transferred > 0 ? $"已{(m == "store" ? "存入" : "取出")} {targetGroup.GetId()} x{transferred}" : "转移失败或目标已满",
                            new
                            {
                                mode = m,
                                containerHandle = foundHandle,
                                label,
                                itemId = targetGroup.GetId(),
                                transferred
                            });
                    }
                });
            }

            if (pending <= 0 && !callbackFired)
            {
                callbackFired = true;
                return (false, "container_full", "目标容器已满", null);
            }

            return (true, "pending", "pending", null);
        }

        public (bool Immediate, bool Ok, string Code, string Message, object? Data) CraftItem(
            string itemId,
            int count,
            Action<bool, string, string, object?> callback)
        {
            if (Backpack == null) return (true, false, "no_inventory", "伙伴背包尚未初始化", null);
            var group = CatalogService.FindGroup(itemId);
            if (group == null) return (true, false, "unknown_item", $"未找到配方物品: {itemId}", null);

            if (!CatalogService.IsUnlocked(group))
            {
                return (true, false, "recipe_locked", $"配方尚未解锁: {group.GetId()}", null);
            }

            if (group is GroupItem gi)
            {
                var craftableIn = gi.GetCraftableInList();
                if (craftableIn != null && craftableIn.Count > 0 && !craftableIn.All(c => c == DataConfig.CraftableIn.Null))
                {
                    var crafter = FindNearbyMatchingCrafter(craftableIn, 12f);
                    if (crafter == null)
                    {
                        var needed = string.Join("/", craftableIn.Where(c => c != DataConfig.CraftableIn.Null).Select(c => c.ToString()));
                        return (true, false, "crafter_required", $"需要靠近制作站 ({needed}, 12m 内)", null);
                    }
                }
            }

            var recipe = group.GetRecipe();
            var ingredients = recipe?.GetIngredientsGroupInRecipe();
            if (ingredients == null || ingredients.Count == 0)
            {
                return (true, false, "no_recipe", $"{group.GetId()} 没有可用合成配方", null);
            }

            int want = Math.Max(1, Math.Min(count <= 0 ? 1 : count, 10));
            int crafted = 0;

            void CraftNext()
            {
                if (crafted >= want)
                {
                    callback(true, "ok", $"已合成 {group.GetId()} x{crafted}", new { itemId = group.GetId(), crafted });
                    return;
                }
                if (Backpack == null || Backpack.IsFull())
                {
                    callback(crafted > 0, crafted > 0 ? "ok" : "backpack_full",
                        crafted > 0 ? $"背包已满，已合成 {group.GetId()} x{crafted}" : "背包已满",
                        new { itemId = group.GetId(), crafted });
                    return;
                }
                if (!Backpack.ContainsItems(ingredients))
                {
                    callback(crafted > 0, crafted > 0 ? "ok" : "missing_ingredients",
                        crafted > 0 ? $"材料不足，已合成 {group.GetId()} x{crafted}" : $"背包材料不足以合成 {group.GetId()}",
                        new { itemId = group.GetId(), crafted });
                    return;
                }

                var toConsume = new List<Group>(ingredients);
                InventoriesHandler.Instance.RemoveItemsFromInventory(toConsume, Backpack, true, false, removed =>
                {
                    if (!removed)
                    {
                        callback(crafted > 0, crafted > 0 ? "ok" : "consume_failed", "扣除合成材料失败",
                            new { itemId = group.GetId(), crafted });
                        return;
                    }

                    InventoriesHandler.Instance.AddItemToInventory(group, Backpack, (added, _) =>
                    {
                        if (added)
                        {
                            crafted++;
                            CraftNext();
                        }
                        else
                        {
                            callback(crafted > 0, crafted > 0 ? "ok" : "add_failed", "添加合成产物失败",
                                new { itemId = group.GetId(), crafted });
                        }
                    });
                });
            }

            CraftNext();
            return (false, true, "pending", "pending", null);
        }

        public (bool Immediate, bool Ok, string Code, string Message, object? Data) BuildStructure(
            string rawItemId,
            Vector3? requestedPos,
            float yawDeg,
            bool snapToFoundation,
            Action<bool, string, string, object?> callback)
        {
            var policy = BuildPolicy.Validate(rawItemId);
            if (!policy.Allowed)
            {
                return (true, false, "build_forbidden", $"建造安全拦截：{policy.Reason}", null);
            }

            if (Backpack == null) return (true, false, "no_inventory", "伙伴背包尚未初始化", null);

            var group = CatalogService.FindGroup(policy.NormalizedId);
            if (group == null || group is not GroupConstructible)
            {
                return (true, false, "unknown_constructible", $"未找到可建造蓝图: {policy.NormalizedId}", null);
            }

            if (!CatalogService.IsUnlocked(group))
            {
                return (true, false, "blueprint_locked", $"蓝图尚未解锁: {group.GetId()}", null);
            }

            var ingredients = group.GetRecipe()?.GetIngredientsGroupInRecipe();
            if (ingredients != null && ingredients.Count > 0 && !Backpack.ContainsItems(ingredients))
            {
                return (true, false, "missing_ingredients", $"背包材料不足以建造 {group.GetId()}", null);
            }

            Vector3 buildPos = requestedPos ?? (transform.position + transform.forward * 4f);
            bool snapped = false;

            if (snapToFoundation)
            {
                if (TrySnapToNearbyFoundation(buildPos, out var snappedPos))
                {
                    buildPos = snappedPos;
                    snapped = true;
                }
            }

            if (!snapped)
            {
                if (Physics.Raycast(buildPos + Vector3.up * 8f, Vector3.down, out var hit, 25f, ~0, QueryTriggerInteraction.Ignore))
                {
                    buildPos = hit.point;
                }
            }

            // Light overlap check to avoid stacking directly inside another machine/container
            var overlaps = Physics.OverlapSphere(buildPos + Vector3.up * 1.1f, 0.85f, ~0, QueryTriggerInteraction.Ignore);
            foreach (var col in overlaps)
            {
                if (col == null) continue;
                var woa = col.GetComponentInParent<WorldObjectAssociated>();
                if (woa != null && woa.GetWorldObject()?.GetGroup() is GroupConstructible existingGc)
                {
                    var eid = existingGc.GetId();
                    if (!eid.StartsWith("Foundation", StringComparison.OrdinalIgnoreCase) &&
                        !eid.StartsWith("Floor", StringComparison.OrdinalIgnoreCase) &&
                        !eid.StartsWith("Platform", StringComparison.OrdinalIgnoreCase))
                    {
                        return (true, false, "build_blocked", $"目标位置已被 {eid} 占用", null);
                    }
                }
            }

            var rot = Quaternion.Euler(0f, yawDeg, 0f);
            var toConsume = ingredients != null ? new List<Group>(ingredients) : new List<Group>();

            void InstantiateNow()
            {
                bool okStart = WorldObjectsHandler.Instance.CreateAndInstantiateWorldObject(
                    group, buildPos, rot, true, false, true, true, spawnedGo =>
                    {
                        callback(spawnedGo != null, spawnedGo != null ? "ok" : "build_failed",
                            spawnedGo != null ? $"已建造 {group.GetId()}" : "游戏建造调用未返回对象",
                            new
                            {
                                built = true,
                                itemId = group.GetId(),
                                position = Vec3Dto.FromUnity(buildPos),
                                yawDeg = WorldSnapshotBuilder.NormalizeYaw(yawDeg),
                                snapped
                            });
                    });

                if (!okStart)
                {
                    callback(false, "build_failed", "WorldObjectsHandler 拒绝创建建筑", null);
                }
            }

            if (toConsume.Count > 0)
            {
                InventoriesHandler.Instance.RemoveItemsFromInventory(toConsume, Backpack, true, false, removed =>
                {
                    if (!removed)
                    {
                        callback(false, "consume_failed", "扣除建造材料失败", null);
                        return;
                    }
                    InstantiateNow();
                });
                return (false, true, "pending", "pending", null);
            }

            InstantiateNow();
            return (false, true, "pending", "pending", null);
        }

        public (bool Ok, string Code, string Message, object? Data) UseItem(string action, string? itemId, int? emoteIndex)
        {
            var act = (action ?? "consume").Trim().ToLowerInvariant();
            if (act == "emote")
            {
                int idx = Mathf.Clamp(emoteIndex ?? 0, 0, 12);
                try { _rig.UpdateAnimator?.SetEmote(idx, true); } catch { }
                return (true, "ok", $"已执行动作 emote #{idx}", new { action = "emote", emoteIndex = idx });
            }

            if (act == "pet")
            {
                try { _rig.UpdateAnimator?.StartUsingTool(); } catch { }
                Invoke(nameof(StopToolAnimDelayed), 1.0f);
                return (true, "ok", "已抚摸附近生物/互动", new { action = "pet" });
            }

            // consume
            if (Backpack == null) return (false, "no_inventory", "伙伴背包尚未初始化", null);
            var group = CatalogService.FindGroup(itemId);
            if (group is not GroupItem gi) return (false, "not_consumable", $"物品不可使用或不存在: {itemId}", null);

            var matches = Backpack.GetWorldObjectsOfGroup(group);
            if (matches == null || matches.Count == 0)
            {
                return (false, "item_missing", $"背包中没有 {group.GetId()}", null);
            }

            var usable = gi.GetUsableType();
            var value = Mathf.Max(20f, gi.GetGroupValue());
            var applied = false;

            if (usable == DataConfig.UsableType.Breathable)
            {
                _oxygen = Mathf.Min(_maxOxygen, _oxygen + value);
                applied = true;
            }
            else if (usable == DataConfig.UsableType.Drinkable)
            {
                _thirst = Mathf.Min(_maxThirst, _thirst + value);
                applied = true;
            }
            else if (usable == DataConfig.UsableType.Eatable)
            {
                _health = Mathf.Min(_maxHealth, _health + value);
                applied = true;
            }
            else if (usable == DataConfig.UsableType.Purify)
            {
                _damages = Mathf.Max(0f, _damages - value);
                applied = true;
            }

            if (!applied)
            {
                return (false, "not_consumable", $"{group.GetId()} 不是可消耗物品 ({usable})", null);
            }

            InventoriesHandler.Instance.RemoveItemFromInventory(matches[0], Backpack, true, null);
            return (true, "ok", $"已使用 {group.GetId()}", new
            {
                action = "consume",
                itemId = group.GetId(),
                usableType = usable.ToString(),
                vitals = GetVitalsDto()
            });
        }

        public (bool Ok, string Code, string Message, object? Data) CaptureVision(
            string mode,
            int width,
            int height,
            float yawOffsetDeg,
            float pitchDeg)
        {
            if (_rig.VisionCamera == null)
            {
                return (false, "no_camera", "伙伴视觉相机未初始化", null);
            }

            int w = Mathf.Clamp(width <= 0 ? 512 : width, 160, 1024);
            int h = Mathf.Clamp(height <= 0 ? 288 : height, 90, 576);
            bool thirdPerson = string.Equals(mode, "third_person", StringComparison.OrdinalIgnoreCase);

            var cam = _rig.VisionCamera;
            if (thirdPerson)
            {
                var backDir = Quaternion.Euler(pitchDeg, transform.eulerAngles.y + yawOffsetDeg, 0f) * Vector3.back;
                cam.transform.position = transform.position + Vector3.up * 2.1f + backDir * 4.2f;
                cam.transform.LookAt(transform.position + Vector3.up * 1.4f);
            }
            else
            {
                cam.transform.position = transform.position + Vector3.up * 1.58f + transform.forward * 0.25f;
                cam.transform.rotation = Quaternion.Euler(pitchDeg, transform.eulerAngles.y + yawOffsetDeg, 0f);
            }

            RenderTexture? rt = null;
            Texture2D? tex = null;
            var prevActive = RenderTexture.active;
            var sw = System.Diagnostics.Stopwatch.StartNew();
            try
            {
                rt = new RenderTexture(w, h, 24, RenderTextureFormat.ARGB32);
                tex = new Texture2D(w, h, TextureFormat.RGB24, false);

                cam.targetTexture = rt;
                cam.Render();
                RenderTexture.active = rt;
                tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
                tex.Apply();

                var jpg = tex.EncodeToJPG(75);
                var b64 = Convert.ToBase64String(jpg);
                sw.Stop();

                return (true, "ok", "ok", new
                {
                    ok = true,
                    mimeType = "image/jpeg",
                    base64 = b64,
                    width = w,
                    height = h,
                    renderMs = (int)sw.ElapsedMilliseconds,
                    mode = thirdPerson ? "third_person" : "first_person",
                    altText = $"{Username} 视角快照 ({w}x{h})"
                });
            }
            catch (Exception ex)
            {
                return (false, "capture_failed", $"视觉抓帧失败: {ex.Message}", null);
            }
            finally
            {
                cam.targetTexture = null;
                RenderTexture.active = prevActive;
                if (rt != null) { rt.Release(); Destroy(rt); }
                if (tex != null) { Destroy(tex); }
            }
        }

        private void StopToolAnimDelayed()
        {
            try { _rig.UpdateAnimator?.StopUsingTool(); } catch { }
        }

        private void Update()
        {
            if (_isDead) return;

            float dt = Time.deltaTime;
            UpdateSpeechBubbleBillboard();
            TickAutoDoors(dt);
            TickVitalsAndReflex(dt);
            TickActiveTask(dt);

            _snapshotTimer += dt;
            if (_snapshotTimer >= 1.0f)
            {
                _snapshotTimer = 0f;
                PushSnapshotNow();
            }
        }

        private void UpdateSpeechBubbleBillboard()
        {
            if (_rig.BubbleRoot != null && _rig.BubbleRoot.activeSelf)
            {
                if (Time.unscaledTime >= _bubbleHideAt)
                {
                    _rig.BubbleRoot.SetActive(false);
                }
                else
                {
                    var cam = Camera.main;
                    if (cam != null)
                    {
                        _rig.BubbleRoot.transform.rotation = Quaternion.LookRotation(
                            _rig.BubbleRoot.transform.position - cam.transform.position);
                    }
                }
            }
        }

        private void TickAutoDoors(float dt)
        {
            _doorTimer += dt;
            if (_doorTimer < 0.4f) return;
            _doorTimer = 0f;

            try
            {
                var cols = Physics.OverlapSphere(transform.position, 3.2f, ~0, QueryTriggerInteraction.Collide);
                foreach (var c in cols)
                {
                    if (c == null) continue;
                    var dh = c.GetComponentInParent<DoorsHandler>();
                    if (dh == null) continue;
                    dh.door1?.OpenDoor();
                    dh.door2?.OpenDoor();
                }
            }
            catch { }
        }

        private void TickVitalsAndReflex(float dt)
        {
            _vitalsTimer += dt;
            _alertCooldownOxygen = Mathf.Max(0f, _alertCooldownOxygen - dt);
            _alertCooldownThirst = Mathf.Max(0f, _alertCooldownThirst - dt);
            _alertCooldownHealth = Mathf.Max(0f, _alertCooldownHealth - dt);
            _alertCooldownDamage = Mathf.Max(0f, _alertCooldownDamage - dt);

            if (_vitalsTimer < 0.25f) return;
            float step = _vitalsTimer;
            _vitalsTimer = 0f;

            // Environment checks
            _inHabitat = IsPositionInLivable(transform.position);
            try
            {
                var water = Managers.GetManager<WaterHandler>();
                _inWater = water != null && water.IsUnderWater(transform.position + Vector3.up * 1.1f);
            }
            catch { _inWater = false; }
            _onGround = WorldSnapshotBuilder.CheckOnGround(transform.position);

            if (_inWater && !_isSwimming)
            {
                _isSwimming = true;
                try { _rig.UpdateAnimator?.StartSwimming(); } catch { }
            }
            else if (!_inWater && _isSwimming)
            {
                _isSwimming = false;
                try { _rig.UpdateAnimator?.StopSwimming(); } catch { }
            }

            // Vitals decay/recovery
            if (_inHabitat)
            {
                _oxygen = Mathf.Min(_maxOxygen, _oxygen + step * 25f);
                _damages = Mathf.Max(0f, _damages - step * 6f);
                _damagesType = _damages > 0.1f ? _damagesType : "none";
            }
            else
            {
                float drain = _inWater ? 3.5f : 1.15f;
                _oxygen = Mathf.Max(0f, _oxygen - step * drain);
            }

            _thirst = Mathf.Max(0f, _thirst - step * 0.16f);

            if (_oxygen <= 0.1f || _thirst <= 0.1f)
            {
                _health = Mathf.Max(0f, _health - step * 4.0f);
            }
            else if (_inHabitat && _thirst > 25f && _health < _maxHealth)
            {
                _health = Mathf.Min(_maxHealth, _health + step * 1.2f);
            }

            // Assisted safety clamp
            if (SurvivalMode == "assisted" && _health < 1f)
            {
                _health = 1f;
            }
            else if (SurvivalMode == "realistic" && _health <= 0f)
            {
                _isDead = true;
                StopAction("died", notifyDone: false);
                _emitEvent("companion_died", new { reason = _oxygen <= 0.1f ? "suffocation" : "health_depleted" });
                _onDied(EntityId);
                return;
            }

            // P1 local survival reflex: low oxygen outside habitat
            if (!_inHabitat && _oxygen <= 30f && !_autoShelterActive)
            {
                // First try consuming an oxygen capsule from backpack
                if (TryAutoConsumeOxygenCapsule())
                {
                    _emitEvent("vitals_alert", new VitalsAlertPayload
                    {
                        Kind = "low_oxygen",
                        Message = "氧气偏低，已自动使用氧气胶囊",
                        AutoShelter = false
                    });
                    _alertCooldownOxygen = 12f;
                }
                else
                {
                    var shelter = FindNearestLivableCenter(80f);
                    if (shelter.HasValue)
                    {
                        _suspendedTaskForShelter = _activeTask != null && !_activeTask.IsAutoShelter ? _activeTask : null;
                        _autoShelterActive = true;
                        _activeTask = new ActiveTask
                        {
                            ActionId = "auto_shelter",
                            Method = "move_to",
                            Label = "自动避险返回舱室",
                            TargetPos = shelter.Value,
                            IsAutoShelter = true
                        };
                        _navPath = null;
                        _emitEvent("vitals_alert", new VitalsAlertPayload
                        {
                            Kind = "low_oxygen",
                            Message = "氧气 <= 30%，正在自动返回最近加压舱室",
                            AutoShelter = true
                        });
                        _alertCooldownOxygen = 15f;
                    }
                    else if (_alertCooldownOxygen <= 0f)
                    {
                        _emitEvent("vitals_alert", new VitalsAlertPayload
                        {
                            Kind = "low_oxygen",
                            Message = $"氧气危险 ({_oxygen:F0}/{_maxOxygen:F0})，附近未找到可进入舱室",
                            AutoShelter = false
                        });
                        _alertCooldownOxygen = 10f;
                    }
                }
            }
            else if (_autoShelterActive && _inHabitat && _oxygen >= 60f)
            {
                _autoShelterActive = false;
                if (_suspendedTaskForShelter != null)
                {
                    _activeTask = _suspendedTaskForShelter;
                    _suspendedTaskForShelter = null;
                    _navPath = null;
                }
                else
                {
                    _activeTask = null;
                    StopMotionAnimations();
                }
            }

            // Other alerts
            if (_thirst <= 20f && _alertCooldownThirst <= 0f)
            {
                _emitEvent("vitals_alert", new VitalsAlertPayload
                {
                    Kind = "low_thirst",
                    Message = $"口渴偏低 ({_thirst:F0}/{_maxThirst:F0})"
                });
                _alertCooldownThirst = 25f;
            }
            if (_health <= 30f && _alertCooldownHealth <= 0f)
            {
                _emitEvent("vitals_alert", new VitalsAlertPayload
                {
                    Kind = "low_health",
                    Message = $"生命值偏低 ({_health:F0}/{_maxHealth:F0})"
                });
                _alertCooldownHealth = 15f;
            }
            if (_damages >= 30f && _alertCooldownDamage <= 0f)
            {
                _emitEvent("vitals_alert", new VitalsAlertPayload
                {
                    Kind = "env_damage",
                    Message = $"环境伤害偏高 ({_damages:F0}/{_maxDamages:F0}, {_damagesType})"
                });
                _alertCooldownDamage = 15f;
            }
        }

        private void TickActiveTask(float dt)
        {
            if (_activeTask == null) return;
            var task = _activeTask;

            if (task.Method == "move_to")
            {
                if (MoveTowardsTarget(task.TargetPos, ArrivalRadius, dt))
                {
                    if (task.IsAutoShelter)
                    {
                        StopMotionAnimations();
                        return;
                    }
                    _activeTask = null;
                    StopMotionAnimations();
                    _emitEvent("action_done", new ActionDonePayload
                    {
                        Method = "move_to",
                        ActionId = task.ActionId,
                        Ok = true,
                        Summary = $"已到达 ({transform.position.x:F1}, {transform.position.y:F1}, {transform.position.z:F1})"
                    });
                }
                return;
            }

            if (task.Method == "follow_player")
            {
                var target = FindFollowTarget(task.FollowPlayerName);
                if (target.HasValue)
                {
                    float d = Vector3.Distance(transform.position, target.Value);
                    if (d > task.FollowDistance)
                    {
                        MoveTowardsTarget(target.Value, task.FollowDistance, dt);
                    }
                    else
                    {
                        StopMotionAnimations();
                    }
                }
                return;
            }

            if (task.Method == "gather_resource")
            {
                TickGatherTask(task, dt);
            }
        }

        private void TickGatherTask(ActiveTask task, float dt)
        {
            if (task.GatherInFlight) return;

            if (task.GatherPickedUp >= task.GatherTargetCount)
            {
                _activeTask = null;
                ReleaseTaskLease(task);
                StopMotionAnimations();
                _emitEvent("action_done", new ActionDonePayload
                {
                    Method = "gather_resource",
                    ActionId = task.ActionId,
                    Ok = true,
                    PickedUp = task.GatherPickedUp,
                    ItemId = task.GatherResolvedId ?? task.GatherItemId,
                    Summary = $"已采集 {task.GatherResolvedId ?? task.GatherItemId} x{task.GatherPickedUp}"
                });
                return;
            }

            if (Backpack == null || Backpack.IsFull())
            {
                _activeTask = null;
                ReleaseTaskLease(task);
                StopMotionAnimations();
                _emitEvent("action_done", new ActionDonePayload
                {
                    Method = "gather_resource",
                    ActionId = task.ActionId,
                    Ok = task.GatherPickedUp > 0,
                    Reason = "backpack_full",
                    PickedUp = task.GatherPickedUp,
                    ItemId = task.GatherResolvedId ?? task.GatherItemId,
                    Summary = $"背包已满，已采集 {task.GatherPickedUp}/{task.GatherTargetCount}"
                });
                return;
            }

            if (task.GatherAnimUntil > 0f)
            {
                if (Time.unscaledTime < task.GatherAnimUntil) return;
                task.GatherAnimUntil = 0f;
                try { _rig.UpdateAnimator?.StopUsingTool(); } catch { }
                ExecuteGatherPickup(task);
                return;
            }

            if (task.CurrentGatherGo == null || !task.CurrentGatherGo.activeInHierarchy)
            {
                ReleaseTaskLease(task);
                if (!AcquireNextGatherTarget(task))
                {
                    _activeTask = null;
                    StopMotionAnimations();
                    _emitEvent("action_done", new ActionDonePayload
                    {
                        Method = "gather_resource",
                        ActionId = task.ActionId,
                        Ok = task.GatherPickedUp > 0,
                        Reason = task.GatherPickedUp > 0 ? "no_more_resources" : "resource_not_found",
                        PickedUp = task.GatherPickedUp,
                        ItemId = task.GatherResolvedId ?? task.GatherItemId,
                        Summary = task.GatherPickedUp > 0
                            ? $"附近已无更多 {task.GatherResolvedId}，共采集 x{task.GatherPickedUp}"
                            : $"附近未找到可采集的 {task.GatherResolvedId}"
                    });
                    return;
                }
            }

            var targetPos = task.CurrentGatherGo!.transform.position;
            if (MoveTowardsTarget(targetPos, GatherInteractRadius, dt))
            {
                StopMotionAnimations();
                var lookDir = targetPos - transform.position;
                lookDir.y = 0f;
                if (lookDir.sqrMagnitude > 0.01f)
                {
                    transform.rotation = Quaternion.LookRotation(lookDir.normalized);
                }

                try { _rig.UpdateAnimator?.StartUsingTool(); } catch { }
                task.GatherAnimUntil = Time.unscaledTime + (task.CurrentGatherIsMinable ? 0.9f : 0.35f);
            }
        }

        private bool AcquireNextGatherTarget(ActiveTask task)
        {
            var wanted = task.GatherResolvedId ?? task.GatherItemId ?? string.Empty;
            float maxSqr = task.GatherMaxDistance * task.GatherMaxDistance;

            GameObject? bestGo = null;
            string? bestHandle = null;
            bool bestIsMinable = false;
            float bestSqr = float.MaxValue;

            void Evaluate(GameObject go, bool isMinable)
            {
                if (go == null || !go.activeInHierarchy) return;
                float sqr = (go.transform.position - transform.position).sqrMagnitude;
                if (sqr > maxSqr || sqr >= bestSqr) return;

                var (handle, group) = WorldSnapshotBuilder.ResolveResourceIdentity(go);
                if (group == null) return;
                if (!string.Equals(group.GetId(), wanted, StringComparison.OrdinalIgnoreCase)) return;
                if (_leases.IsLeasedByOther(handle, EntityId)) return;

                bestGo = go;
                bestHandle = handle;
                bestIsMinable = isMinable;
                bestSqr = sqr;
            }

            foreach (var g in UnityEngine.Object.FindObjectsByType<ActionGrabable>(FindObjectsSortMode.None))
            {
                if (g != null && g.GetCanGrab()) Evaluate(g.gameObject, false);
            }
            foreach (var m in UnityEngine.Object.FindObjectsByType<ActionMinable>(FindObjectsSortMode.None))
            {
                if (m != null) Evaluate(m.gameObject, true);
            }

            if (bestGo == null || bestHandle == null) return false;
            if (!_leases.TryAcquire(bestHandle, EntityId)) return false;

            task.CurrentGatherGo = bestGo;
            task.CurrentLeaseHandle = bestHandle;
            task.CurrentGatherIsMinable = bestIsMinable;
            task.TargetPos = bestGo.transform.position;
            _navPath = null;
            return true;
        }

        private void ExecuteGatherPickup(ActiveTask task)
        {
            var go = task.CurrentGatherGo;
            var handle = task.CurrentLeaseHandle;
            if (go == null || !go.activeInHierarchy || Backpack == null)
            {
                ReleaseTaskLease(task);
                return;
            }

            var woa = go.GetComponent<WorldObjectAssociated>() ?? go.GetComponentInParent<WorldObjectAssociated>();
            var existingWo = woa?.GetWorldObject();

            if (existingWo != null)
            {
                task.GatherInFlight = true;
                InventoriesHandler.Instance.AddWorldObjectToInventory(existingWo, Backpack, true, ok =>
                {
                    task.GatherInFlight = false;
                    if (ok)
                    {
                        task.GatherPickedUp++;
                        _emitEvent("action_progress", new ActionProgressPayload
                        {
                            Method = "gather_resource",
                            ActionId = task.ActionId,
                            Status = "picked",
                            Message = $"拾取 {existingWo.GetGroup()?.GetId()} ({task.GatherPickedUp}/{task.GatherTargetCount})",
                            Progress = $"{task.GatherPickedUp}/{task.GatherTargetCount}"
                        });
                    }
                    ReleaseTaskLease(task);
                    task.CurrentGatherGo = null;
                });
                return;
            }

            var wofs = go.GetComponent<WorldObjectFromScene>() ?? go.GetComponentInParent<WorldObjectFromScene>();
            var gd = wofs?.GetGroupData();
            if (wofs != null && gd != null)
            {
                var grp = GroupsHandler.GetGroupViaId(gd.id);
                if (grp != null)
                {
                    var newWo = WorldObjectsHandler.Instance.CreateNewWorldObject(grp, 0, null, true);
                    if (newWo != null)
                    {
                        task.GatherInFlight = true;
                        var pos = go.transform.position;
                        InventoriesHandler.Instance.AddWorldObjectToInventory(newWo, Backpack, true, ok =>
                        {
                            task.GatherInFlight = false;
                            if (ok)
                            {
                                try
                                {
                                    WorldObjectsHandler.Instance.DisableWorldObjectFromScene(wofs.GetUniqueId(), grp.stableHashCode, false, pos);
                                    go.SetActive(false);
                                }
                                catch { }

                                task.GatherPickedUp++;
                                _emitEvent("action_progress", new ActionProgressPayload
                                {
                                    Method = "gather_resource",
                                    ActionId = task.ActionId,
                                    Status = "picked",
                                    Message = $"采集 {grp.GetId()} ({task.GatherPickedUp}/{task.GatherTargetCount})",
                                    Progress = $"{task.GatherPickedUp}/{task.GatherTargetCount}"
                                });
                            }
                            ReleaseTaskLease(task);
                            task.CurrentGatherGo = null;
                        });
                        return;
                    }
                }
            }

            ReleaseTaskLease(task);
            task.CurrentGatherGo = null;
        }

        private bool MoveTowardsTarget(Vector3 destination, float stopDist, float dt)
        {
            Vector3 current = transform.position;
            Vector3 flatDiff = new(destination.x - current.x, 0f, destination.z - current.z);
            float flatDist = flatDiff.magnitude;
            if (flatDist <= stopDist && Mathf.Abs(destination.y - current.y) < 3.0f)
            {
                return true;
            }

            // Refresh NavMesh path periodically
            _navRepathTimer -= dt;
            if (_navPath == null || _navRepathTimer <= 0f)
            {
                _navRepathTimer = 1.0f;
                try
                {
                    var p = new NavMeshPath();
                    if (NavMesh.CalculatePath(current, destination, NavMesh.AllAreas, p) &&
                        p.corners != null && p.corners.Length > 1)
                    {
                        _navPath = p;
                        _navCornerIndex = 1;
                    }
                    else
                    {
                        _navPath = null;
                    }
                }
                catch { _navPath = null; }
            }

            Vector3 steerTarget = destination;
            if (_navPath != null && _navCornerIndex < _navPath.corners.Length)
            {
                var corner = _navPath.corners[_navCornerIndex];
                if (Vector3.Distance(new Vector3(current.x, 0f, current.z), new Vector3(corner.x, 0f, corner.z)) < 1.1f)
                {
                    _navCornerIndex++;
                }
                if (_navCornerIndex < _navPath.corners.Length)
                {
                    steerTarget = _navPath.corners[_navCornerIndex];
                }
            }

            Vector3 dir = new(steerTarget.x - current.x, 0f, steerTarget.z - current.z);
            if (dir.sqrMagnitude < 0.001f) return true;
            dir.Normalize();

            // Stuck recovery nudge
            if (Vector3.Distance(current, _lastProgressPos) > 0.35f)
            {
                _lastProgressPos = current;
                _stuckTimer = 0f;
            }
            else
            {
                _stuckTimer += dt;
                if (_stuckTimer >= 2.5f)
                {
                    _stuckTimer = 0f;
                    var side = Vector3.Cross(Vector3.up, dir).normalized;
                    dir = (dir + side * 0.9f).normalized;
                    current += Vector3.up * 0.8f;
                }
            }

            float speed = _inWater ? SwimSpeed : (_isJetpacking ? GlideSpeed : MoveSpeed);
            Vector3 nextPos = current + dir * (speed * dt);

            // Ground height alignment / cliff jetpack glide
            bool groundFound = Physics.Raycast(
                new Vector3(nextPos.x, current.y + 4.5f, nextPos.z),
                Vector3.down,
                out var hit,
                16f,
                ~0,
                QueryTriggerInteraction.Ignore);

            if (groundFound)
            {
                float heightDelta = hit.point.y - current.y;
                if (heightDelta > 1.8f || heightDelta < -3.5f)
                {
                    SetJetpack(true);
                    nextPos.y = Mathf.MoveTowards(current.y, Mathf.Max(hit.point.y + 0.5f, destination.y), dt * 4.5f);
                }
                else
                {
                    SetJetpack(false);
                    nextPos.y = Mathf.MoveTowards(current.y, hit.point.y, dt * 8.0f);
                }
            }
            else
            {
                SetJetpack(true);
                nextPos.y = Mathf.MoveTowards(current.y, destination.y, dt * 3.8f);
            }

            transform.position = nextPos;
            transform.rotation = Quaternion.Slerp(transform.rotation, Quaternion.LookRotation(dir), Mathf.Clamp01(dt * 10f));
            return false;
        }

        private void SetJetpack(bool active)
        {
            if (_isJetpacking == active) return;
            _isJetpacking = active;
            try
            {
                if (active) _rig.UpdateAnimator?.StartJetpack();
                else _rig.UpdateAnimator?.StopJetpack();
            }
            catch { }
        }

        private void StopMotionAnimations()
        {
            SetJetpack(false);
            try { _rig.UpdateAnimator?.StopUsingTool(); } catch { }
        }

        private void ReleaseTaskLease(ActiveTask task)
        {
            if (!string.IsNullOrEmpty(task.CurrentLeaseHandle))
            {
                _leases.Release(task.CurrentLeaseHandle, EntityId);
                task.CurrentLeaseHandle = null;
            }
        }

        private Vector3? FindFollowTarget(string? playerName)
        {
            if (!string.IsNullOrWhiteSpace(playerName))
            {
                foreach (var c in _getAllCompanions())
                {
                    if (!string.Equals(c.EntityId, EntityId, StringComparison.Ordinal) &&
                        string.Equals(c.Username, playerName, StringComparison.OrdinalIgnoreCase))
                    {
                        return c.Position;
                    }
                }
            }
            var host = WorldSnapshotBuilder.GetHostController();
            return host != null ? host.transform.position : null;
        }

        private bool TryAutoConsumeOxygenCapsule()
        {
            if (Backpack == null) return false;
            var items = Backpack.GetInsideWorldObjects();
            if (items == null) return false;
            foreach (var wo in items)
            {
                if (wo?.GetGroup() is GroupItem gi && gi.GetUsableType() == DataConfig.UsableType.Breathable)
                {
                    float val = Mathf.Max(40f, gi.GetGroupValue());
                    _oxygen = Mathf.Min(_maxOxygen, _oxygen + val);
                    InventoriesHandler.Instance.RemoveItemFromInventory(wo, Backpack, true, null);
                    return true;
                }
            }
            return false;
        }

        private static bool IsPositionInLivable(Vector3 pos)
        {
            try
            {
                var cols = Physics.OverlapSphere(pos + Vector3.up * 0.8f, 0.35f, ~0, QueryTriggerInteraction.Collide);
                foreach (var c in cols)
                {
                    if (c == null) continue;
                    var tag = c.GetComponent<HomemadeTag>() ?? c.GetComponentInParent<HomemadeTag>();
                    if (tag != null && tag.GetHomemadeTag() == DataConfig.HomemadeTag.IsInsideLivable)
                    {
                        return true;
                    }
                }
            }
            catch { }
            return false;
        }

        private Vector3? FindNearestLivableCenter(float maxRadius)
        {
            Vector3? best = null;
            float bestSqr = maxRadius * maxRadius;
            try
            {
                var cols = Physics.OverlapSphere(transform.position, maxRadius, ~0, QueryTriggerInteraction.Collide);
                foreach (var c in cols)
                {
                    if (c == null) continue;
                    var tag = c.GetComponent<HomemadeTag>() ?? c.GetComponentInParent<HomemadeTag>();
                    if (tag == null || tag.GetHomemadeTag() != DataConfig.HomemadeTag.IsInsideLivable) continue;

                    var center = c.bounds.center;
                    float sqr = (center - transform.position).sqrMagnitude;
                    if (sqr < bestSqr)
                    {
                        bestSqr = sqr;
                        best = new Vector3(center.x, c.bounds.min.y + 0.1f, center.z);
                    }
                }
            }
            catch { }
            return best;
        }

        private Inventory? FindContainerByHandleOrNearest(string? handle, out string foundHandle, out string label)
        {
            foundHandle = string.Empty;
            label = string.Empty;

            if (!string.IsNullOrWhiteSpace(handle) && handle.StartsWith("inv:", StringComparison.OrdinalIgnoreCase))
            {
                if (int.TryParse(handle.Substring(4), out var id))
                {
                    var inv = InventoriesHandler.Instance?.GetInventoryById(id);
                    if (inv != null)
                    {
                        foundHandle = $"inv:{id}";
                        label = $"Container #{id}";
                        return inv;
                    }
                }
            }

            // Fallback: nearest non-player/non-companion container within 12m
            var excluded = new HashSet<int>();
            if (Backpack != null) excluded.Add(Backpack.GetId());
            var host = WorldSnapshotBuilder.GetHostController();
            var hbp = host?.GetPlayerBackpack()?.GetInventory();
            if (hbp != null) excluded.Add(hbp.GetId());
            foreach (var c in _getAllCompanions())
            {
                if (c.Backpack != null) excluded.Add(c.Backpack.GetId());
            }

            Inventory? best = null;
            float bestSqr = 12f * 12f;
            foreach (var ia in UnityEngine.Object.FindObjectsByType<InventoryAssociated>(FindObjectsSortMode.None))
            {
                if (ia == null || !ia.gameObject.activeInHierarchy) continue;
                var invId = ia.GetInventoryId();
                if (invId <= 0 || excluded.Contains(invId)) continue;
                float sqr = (ia.transform.position - transform.position).sqrMagnitude;
                if (sqr >= bestSqr) continue;
                var inv = InventoriesHandler.Instance?.GetInventoryById(invId);
                if (inv == null) continue;
                best = inv;
                bestSqr = sqr;
                foundHandle = $"inv:{invId}";
                label = ia.gameObject.name;
            }
            return best;
        }

        private ActionCrafter? FindNearbyMatchingCrafter(List<DataConfig.CraftableIn> allowed, float maxRadius)
        {
            float maxSqr = maxRadius * maxRadius;
            foreach (var c in UnityEngine.Object.FindObjectsByType<ActionCrafter>(FindObjectsSortMode.None))
            {
                if (c == null || !c.gameObject.activeInHierarchy) continue;
                if ((c.transform.position - transform.position).sqrMagnitude > maxSqr) continue;
                if (allowed.Contains(c.GetCrafterIdentifier()))
                {
                    return c;
                }
            }
            return null;
        }

        private bool TrySnapToNearbyFoundation(Vector3 rawPos, out Vector3 snappedPos)
        {
            snappedPos = rawPos;
            var constructed = WorldObjectsHandler.Instance?.GetConstructedWorldObjects();
            if (constructed == null) return false;

            float bestSqr = 8f * 8f;
            WorldObject? nearest = null;
            foreach (var wo in constructed)
            {
                if (wo == null) continue;
                var grp = wo.GetGroup();
                if (grp == null) continue;
                var id = grp.GetId();
                if (!id.StartsWith("Foundation", StringComparison.OrdinalIgnoreCase) &&
                    !id.StartsWith("Floor", StringComparison.OrdinalIgnoreCase) &&
                    !id.StartsWith("Platform", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                float sqr = (wo.GetPosition() - rawPos).sqrMagnitude;
                if (sqr < bestSqr)
                {
                    bestSqr = sqr;
                    nearest = wo;
                }
            }

            if (nearest == null) return false;
            var basePos = nearest.GetPosition();
            snappedPos = new Vector3(
                Mathf.Round((rawPos.x - basePos.x) / 4f) * 4f + basePos.x,
                basePos.y,
                Mathf.Round((rawPos.z - basePos.z) / 4f) * 4f + basePos.z);
            return true;
        }

        private void OnDestroy()
        {
            _leases?.ReleaseAllForEntity(EntityId);
        }
    }
}
