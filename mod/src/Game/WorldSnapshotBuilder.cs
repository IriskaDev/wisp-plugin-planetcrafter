using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using HarmonyLib;
using SpaceCraft;
using Unity.Netcode;
using UnityEngine;
using WispPlanetCrafterBridge.Protocol;

namespace WispPlanetCrafterBridge.Game
{
    public interface ICompanionSnapshotSource
    {
        string EntityId { get; }
        string Username { get; }
        int SkinIndex { get; }
        Vector3 Position { get; }
        float YawDeg { get; }
        Inventory? Backpack { get; }
        VitalsDto GetVitalsDto();
        ActiveActionDto? GetActiveActionDto();
    }

    public static class WorldSnapshotBuilder
    {
        private const int MaxResources = 24;
        private const int MaxContainers = 16;
        private const int MaxStructures = 24;
        private const int MaxPreviewItems = 12;

        private static readonly FieldInfo? FieldMeteoIndex =
            AccessTools.Field(typeof(MeteoHandler), "_selectedDataMeteoEventIndex");
        private static readonly FieldInfo? FieldMeteoAsteroid =
            AccessTools.Field(typeof(MeteoHandler), "_selectedAsteroidEventData");
        private static readonly FieldInfo? FieldMeteoEvents =
            AccessTools.Field(typeof(MeteoHandler), "_meteoEvents");

        private static readonly FieldInfo? FieldOxygenMax =
            AccessTools.Field(typeof(PlayerGaugesHandler), "_oxygenMaxValue");
        private static readonly FieldInfo? FieldThirstMax =
            AccessTools.Field(typeof(PlayerGaugesHandler), "_thirstMaxValue");
        private static readonly FieldInfo? FieldHealthMax =
            AccessTools.Field(typeof(PlayerGaugesHandler), "_healthMaxValue");
        private static readonly FieldInfo? FieldDamagesMax =
            AccessTools.Field(typeof(PlayerGaugesHandler), "_damagesMaxValue");
        private static readonly FieldInfo? FieldDamagesType =
            AccessTools.Field(typeof(PlayerGaugesHandler), "_damagesType");

        public static bool IsGameWorldReady()
        {
            try
            {
                var loader = Managers.GetManager<PlanetLoader>();
                if (loader == null || !loader.GetIsLoaded()) return false;
                if (WorldObjectsHandler.Instance == null || !WorldObjectsHandler.Instance.GetHasLoadedData()) return false;
                var pm = Managers.GetManager<PlayersManager>();
                return pm != null && pm.GetActivePlayerController() != null;
            }
            catch
            {
                return false;
            }
        }

        public static string GetCurrentSaveName()
        {
            try
            {
                var saved = Managers.GetManager<SavedDataHandler>();
                return saved?.GetCurrentSaveFileName() ?? string.Empty;
            }
            catch
            {
                return string.Empty;
            }
        }

        public static (string PlanetId, int PlanetHash) GetCurrentPlanet()
        {
            try
            {
                var loader = Managers.GetManager<PlanetLoader>();
                var pd = loader?.GetCurrentPlanetData();
                if (pd != null)
                {
                    return (pd.GetPlanetId() ?? string.Empty, pd.GetPlanetHash());
                }
            }
            catch
            {
                // Ignore
            }
            return (string.Empty, 0);
        }

        public static WorldSnapshot Build(
            ICompanionSnapshotSource? companion,
            IEnumerable<ICompanionSnapshotSource> allCompanions,
            float radius = 45f)
        {
            var clampedRadius = Mathf.Clamp(radius <= 0f ? 45f : radius, 5f, 150f);
            var (planetId, planetHash) = GetCurrentPlanet();
            var host = GetHostController();

            Vector3 origin = companion != null
                ? companion.Position
                : (host != null ? host.transform.position : Vector3.zero);

            var vitals = companion != null
                ? companion.GetVitalsDto()
                : BuildHostVitals(host);

            var (isMeteor, weatherLabel) = ReadWeather();
            var dayTime = ReadDayTime();
            var terra = ReadTerraforming(planetId, planetHash);

            var excludedInvIds = CollectExcludedInventoryIds(host, allCompanions);

            var snapshot = new WorldSnapshot
            {
                CapturedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                SaveName = GetCurrentSaveName(),
                PlanetId = planetId,
                IsRainingMeteor = isMeteor,
                WeatherLabel = weatherLabel,
                DayTimeNormalized = dayTime,
                ActiveAction = companion?.GetActiveActionDto(),
                Vitals = vitals,
                Terraforming = terra,
                BackpackCapacity = companion?.Backpack?.GetSize() ?? 0,
                Backpack = SummarizeInventory(companion?.Backpack),
                NearbyPlayers = ScanPlayers(origin, companion?.EntityId, host, allCompanions),
                NearbyResources = ScanResources(origin, clampedRadius),
                NearbyContainers = ScanContainers(origin, clampedRadius, excludedInvIds),
                NearbyStructures = ScanStructures(origin, clampedRadius)
            };

            return snapshot;
        }

        public static PlayerMainController? GetHostController()
        {
            try
            {
                return Managers.GetManager<PlayersManager>()?.GetActivePlayerController();
            }
            catch
            {
                return null;
            }
        }

        public static VitalsDto BuildHostVitals(PlayerMainController? host)
        {
            if (host == null)
            {
                return new VitalsDto
                {
                    Oxygen = 100f,
                    MaxOxygen = 100f,
                    Thirst = 100f,
                    MaxThirst = 100f,
                    Health = 100f,
                    MaxHealth = 100f,
                    Damages = 0f,
                    MaxDamages = 100f,
                    DamagesType = "none"
                };
            }

            var gauges = host.GetPlayerGaugesHandler();
            var env = host.GetPlayerDirectEnvironment();
            var pos = host.transform.position;

            float ox = gauges != null ? gauges.GetPlayerOxygenValue() : 100f;
            float oxMax = ReadNetFloat(FieldOxygenMax, gauges, 100f);
            float th = gauges != null ? gauges.GetPlayerThirstValue() : 100f;
            float thMax = ReadNetFloat(FieldThirstMax, gauges, 100f);
            float hp = gauges != null ? gauges.GetPlayerHealthValue() : 100f;
            float hpMax = ReadNetFloat(FieldHealthMax, gauges, 100f);
            float dmg = gauges != null ? gauges.GetPlayerDamagesValue() : 0f;
            float dmgMax = ReadNetFloat(FieldDamagesMax, gauges, 100f);
            string dmgType = ReadDamagesType(gauges);

            bool inHabitat = env != null && env.GetIsInLivable();
            bool inWater = env != null && env.GetIsUnderwater();

            int? skinIndex = null;
            try
            {
                skinIndex = host.GetPlayerEquipment()?.GetCurrentSkinIndex();
            }
            catch { }

            return new VitalsDto
            {
                Oxygen = (float)Math.Round(ox, 1),
                MaxOxygen = (float)Math.Round(Mathf.Max(1f, oxMax), 1),
                Thirst = (float)Math.Round(th, 1),
                MaxThirst = (float)Math.Round(Mathf.Max(1f, thMax), 1),
                Health = (float)Math.Round(hp, 1),
                MaxHealth = (float)Math.Round(Mathf.Max(1f, hpMax), 1),
                InHabitat = inHabitat,
                InWater = inWater,
                OnGround = CheckOnGround(pos),
                Position = Vec3Dto.FromUnity(pos),
                YawDeg = NormalizeYaw(host.transform.eulerAngles.y),
                Damages = (float)Math.Round(dmg, 1),
                MaxDamages = (float)Math.Round(Mathf.Max(1f, dmgMax), 1),
                DamagesType = dmgType,
                SkinIndex = skinIndex,
                AutoShelterActive = false
            };
        }

        public static TerraformingDto ReadTerraforming(string planetId, int planetHash)
        {
            var dto = new TerraformingDto();
            try
            {
                var units = Managers.GetManager<WorldUnitsHandler>();
                if (units != null && !string.IsNullOrEmpty(planetId))
                {
                    dto.Ti = SafeUnitValue(units, DataConfig.WorldUnitType.Terraformation, planetId);
                    dto.OxygenPpt = SafeUnitValue(units, DataConfig.WorldUnitType.Oxygen, planetId);
                    dto.HeatNk = SafeUnitValue(units, DataConfig.WorldUnitType.Heat, planetId);
                    dto.PressureNpa = SafeUnitValue(units, DataConfig.WorldUnitType.Pressure, planetId);
                    dto.BiomassG = SafeUnitValue(units, DataConfig.WorldUnitType.Biomass, planetId);

                    var pur = units.GetUnit(DataConfig.WorldUnitType.Purification, planetId);
                    if (pur != null && pur.GetValue() > 0)
                    {
                        dto.Purification = pur.GetValue();
                    }

                    var mag = units.GetUnit(DataConfig.WorldUnitType.MagneticStabilization, planetId);
                    if (mag != null && mag.GetValue() > 0)
                    {
                        dto.MagneticStabilization = mag.GetValue();
                    }

                    var energy = units.GetUnit(DataConfig.WorldUnitType.Energy, planetId);
                    if (energy != null)
                    {
                        dto.PowerProduced = (float)Math.Round(energy.GetIncreaseValuePersSec(), 2);
                        dto.PowerConsumed = (float)Math.Round(energy.GetDecreaseValuePersSec(), 2);
                    }
                }
            }
            catch { }

            try
            {
                var energyReq = Managers.GetManager<RequireEnergyHandler>();
                if (energyReq != null)
                {
                    dto.Blackout = !energyReq.HasEnoughEnergy(planetHash);
                }
            }
            catch { }

            try
            {
                var stages = Managers.GetManager<TerraformStagesHandler>();
                if (stages != null)
                {
                    var current = stages.GetCurrentGlobalStage();
                    if (current != null)
                    {
                        dto.StageLabel = CatalogService.GetLocalizedStage(current.GetTerraId());
                    }
                    var next = stages.GetNextGlobalStage();
                    if (next != null)
                    {
                        dto.NextStageLabel = CatalogService.GetLocalizedStage(next.GetTerraId());
                        dto.NextStageCompletion = Math.Round(stages.GetNextGlobalStageCompletion(), 4);
                    }
                }
            }
            catch { }

            return dto;
        }

        private static double SafeUnitValue(WorldUnitsHandler units, DataConfig.WorldUnitType type, string planetId)
        {
            try
            {
                var u = units.GetUnit(type, planetId);
                return u != null ? Math.Round(u.GetValue(), 2) : 0d;
            }
            catch
            {
                return 0d;
            }
        }

        private static (bool IsMeteor, string WeatherLabel) ReadWeather()
        {
            try
            {
                var meteo = Managers.GetManager<MeteoHandler>();
                if (meteo == null) return (false, "clear");

                var asteroid = FieldMeteoAsteroid?.GetValue(meteo);
                if (asteroid != null)
                {
                    return (true, "meteor_shower");
                }

                var idxVar = FieldMeteoIndex?.GetValue(meteo) as NetworkVariable<int>;
                var events = FieldMeteoEvents?.GetValue(meteo) as List<MeteoEventData>;
                if (idxVar != null && events != null)
                {
                    int idx = idxVar.Value;
                    if (idx >= 0 && idx < events.Count)
                    {
                        var ev = events[idx];
                        if (ev != null)
                        {
                            if (ev.asteroidEventData != null)
                            {
                                return (true, "meteor_shower");
                            }
                            if (ev.cooldownRangeInSecondsBetweenTwoLightning.y > 0f)
                            {
                                return (false, "storm");
                            }
                            if (ev.rainEmission > 0)
                            {
                                return (false, "rain");
                            }
                            return (false, "overcast");
                        }
                    }
                }
            }
            catch { }

            return (false, "clear");
        }

        private static float? ReadDayTime()
        {
            try
            {
                var cycle = Managers.GetManager<EnvironmentDayNightCycle>();
                if (cycle == null) return null;
                return (float)Math.Round(Mathf.Clamp01(cycle.GetDayNightLerpValue()), 3);
            }
            catch
            {
                return null;
            }
        }

        private static HashSet<int> CollectExcludedInventoryIds(
            PlayerMainController? host,
            IEnumerable<ICompanionSnapshotSource> companions)
        {
            var ids = new HashSet<int>();
            try
            {
                var hostBp = host?.GetPlayerBackpack()?.GetInventory();
                if (hostBp != null) ids.Add(hostBp.GetId());
                var hostEq = host?.GetPlayerEquipment()?.GetInventory();
                if (hostEq != null) ids.Add(hostEq.GetId());
            }
            catch { }

            foreach (var c in companions)
            {
                try
                {
                    if (c.Backpack != null) ids.Add(c.Backpack.GetId());
                }
                catch { }
            }
            return ids;
        }

        public static List<InventoryItemDto> SummarizeInventory(Inventory? inventory, int maxStacks = 64)
        {
            var result = new List<InventoryItemDto>();
            if (inventory == null) return result;
            try
            {
                var items = inventory.GetInsideWorldObjects();
                if (items == null) return result;

                var grouped = items
                    .Where(w => w != null && w.GetGroup() != null)
                    .GroupBy(w => w.GetGroup().GetId(), StringComparer.OrdinalIgnoreCase);

                foreach (var g in grouped)
                {
                    var sample = g.First().GetGroup();
                    result.Add(new InventoryItemDto
                    {
                        ItemId = sample.GetId(),
                        DisplayName = CatalogService.GetLocalizedName(sample),
                        Count = g.Count()
                    });
                    if (result.Count >= maxStacks) break;
                }
            }
            catch { }
            return result;
        }

        private static List<NearbyPlayerDto> ScanPlayers(
            Vector3 origin,
            string? selfEntityId,
            PlayerMainController? host,
            IEnumerable<ICompanionSnapshotSource> companions)
        {
            var list = new List<NearbyPlayerDto>();

            if (host != null)
            {
                var pos = host.transform.position;
                bool inHab = false;
                try { inHab = host.GetPlayerDirectEnvironment()?.GetIsInLivable() ?? false; } catch { }
                list.Add(new NearbyPlayerDto
                {
                    Name = string.IsNullOrWhiteSpace(host.playerName) ? "Host" : host.playerName,
                    IsHost = true,
                    IsCompanion = false,
                    Distance = (float)Math.Round(Vector3.Distance(origin, pos), 2),
                    Position = Vec3Dto.FromUnity(pos),
                    InHabitat = inHab
                });
            }

            foreach (var c in companions)
            {
                if (selfEntityId != null && string.Equals(c.EntityId, selfEntityId, StringComparison.Ordinal))
                {
                    continue;
                }
                var v = c.GetVitalsDto();
                list.Add(new NearbyPlayerDto
                {
                    Name = c.Username,
                    IsHost = false,
                    IsCompanion = true,
                    Distance = (float)Math.Round(Vector3.Distance(origin, c.Position), 2),
                    Position = Vec3Dto.FromUnity(c.Position),
                    InHabitat = v.InHabitat
                });
            }

            return list.OrderBy(p => p.Distance).ToList();
        }

        private static List<NearbyResourceDto> ScanResources(Vector3 origin, float radius)
        {
            var results = new List<NearbyResourceDto>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            float sqrMax = radius * radius;

            try
            {
                var grabables = UnityEngine.Object.FindObjectsByType<ActionGrabable>(FindObjectsSortMode.None);
                foreach (var g in grabables)
                {
                    if (g == null || !g.gameObject.activeInHierarchy || !g.GetCanGrab()) continue;
                    var pos = g.transform.position;
                    float sqr = (pos - origin).sqrMagnitude;
                    if (sqr > sqrMax) continue;

                    var (handle, group) = ResolveResourceIdentity(g.gameObject);
                    if (group == null || !seen.Add(handle)) continue;

                    results.Add(new NearbyResourceDto
                    {
                        Handle = handle,
                        ItemId = group.GetId(),
                        DisplayName = CatalogService.GetLocalizedName(group),
                        Distance = (float)Math.Round(Mathf.Sqrt(sqr), 2),
                        Position = Vec3Dto.FromUnity(pos),
                        Extractable = false
                    });
                }
            }
            catch { }

            try
            {
                var minables = UnityEngine.Object.FindObjectsByType<ActionMinable>(FindObjectsSortMode.None);
                foreach (var m in minables)
                {
                    if (m == null || !m.gameObject.activeInHierarchy) continue;
                    var pos = m.transform.position;
                    float sqr = (pos - origin).sqrMagnitude;
                    if (sqr > sqrMax) continue;

                    var (handle, group) = ResolveResourceIdentity(m.gameObject);
                    if (group == null || !seen.Add(handle)) continue;

                    results.Add(new NearbyResourceDto
                    {
                        Handle = handle,
                        ItemId = group.GetId(),
                        DisplayName = CatalogService.GetLocalizedName(group),
                        Distance = (float)Math.Round(Mathf.Sqrt(sqr), 2),
                        Position = Vec3Dto.FromUnity(pos),
                        Extractable = true
                    });
                }
            }
            catch { }

            return results
                .OrderBy(r => r.Distance)
                .Take(MaxResources)
                .ToList();
        }

        public static (string Handle, Group? Group) ResolveResourceIdentity(GameObject go)
        {
            var woa = go.GetComponent<WorldObjectAssociated>() ?? go.GetComponentInParent<WorldObjectAssociated>();
            if (woa != null)
            {
                var wo = woa.GetWorldObject();
                if (wo != null && wo.GetGroup() != null)
                {
                    return ($"wo:{wo.GetId()}", wo.GetGroup());
                }
            }

            var wofs = go.GetComponent<WorldObjectFromScene>() ?? go.GetComponentInParent<WorldObjectFromScene>();
            if (wofs != null)
            {
                var gd = wofs.GetGroupData();
                if (gd != null && !string.IsNullOrEmpty(gd.id))
                {
                    var grp = GroupsHandler.GetGroupViaId(gd.id);
                    return ($"scene:{wofs.GetUniqueId()}", grp);
                }
            }

            return ($"go:{go.GetInstanceID()}", null);
        }

        private static List<NearbyContainerDto> ScanContainers(
            Vector3 origin,
            float radius,
            HashSet<int> excludedInventoryIds)
        {
            var results = new List<NearbyContainerDto>();
            float sqrMax = radius * radius;
            try
            {
                var assocs = UnityEngine.Object.FindObjectsByType<InventoryAssociated>(FindObjectsSortMode.None);
                foreach (var ia in assocs)
                {
                    if (ia == null || !ia.gameObject.activeInHierarchy) continue;
                    var invId = ia.GetInventoryId();
                    if (invId <= 0 || excludedInventoryIds.Contains(invId)) continue;

                    var pos = ia.transform.position;
                    float sqr = (pos - origin).sqrMagnitude;
                    if (sqr > sqrMax) continue;

                    var inv = InventoriesHandler.Instance?.GetInventoryById(invId);
                    if (inv == null) continue;

                    string label = ia.gameObject.name;
                    var woa = ia.GetComponent<WorldObjectAssociated>() ?? ia.GetComponentInParent<WorldObjectAssociated>();
                    var wo = woa?.GetWorldObject();
                    if (wo != null)
                    {
                        var customText = wo.GetText();
                        label = !string.IsNullOrWhiteSpace(customText)
                            ? customText
                            : CatalogService.GetLocalizedName(wo.GetGroup());
                    }

                    int used = inv.GetInsideWorldObjects()?.Count ?? 0;
                    results.Add(new NearbyContainerDto
                    {
                        Handle = $"inv:{invId}",
                        Label = string.IsNullOrWhiteSpace(label) ? $"Container #{invId}" : label,
                        Distance = (float)Math.Round(Mathf.Sqrt(sqr), 2),
                        Position = Vec3Dto.FromUnity(pos),
                        TotalSlots = inv.GetSize(),
                        UsedSlots = used,
                        PreviewItems = SummarizeInventory(inv, MaxPreviewItems)
                    });
                }
            }
            catch { }

            return results
                .OrderBy(c => c.Distance)
                .Take(MaxContainers)
                .ToList();
        }

        private static List<NearbyStructureDto> ScanStructures(Vector3 origin, float radius)
        {
            var results = new List<NearbyStructureDto>();
            float sqrMax = radius * radius;
            try
            {
                var constructed = WorldObjectsHandler.Instance?.GetConstructedWorldObjects();
                if (constructed == null) return results;

                foreach (var wo in constructed)
                {
                    if (wo == null || wo.GetGroup() == null) continue;
                    var pos = wo.GetPosition();
                    float sqr = (pos - origin).sqrMagnitude;
                    if (sqr > sqrMax) continue;

                    var grp = wo.GetGroup();
                    results.Add(new NearbyStructureDto
                    {
                        Handle = $"wo:{wo.GetId()}",
                        GroupId = grp.GetId(),
                        Label = CatalogService.GetLocalizedName(grp),
                        Distance = (float)Math.Round(Mathf.Sqrt(sqr), 2),
                        Position = Vec3Dto.FromUnity(pos)
                    });
                }
            }
            catch { }

            return results
                .OrderBy(s => s.Distance)
                .Take(MaxStructures)
                .ToList();
        }

        public static bool CheckOnGround(Vector3 position)
        {
            return Physics.Raycast(position + Vector3.up * 0.6f, Vector3.down, 1.3f, ~0, QueryTriggerInteraction.Ignore);
        }

        public static float NormalizeYaw(float rawDeg)
        {
            var y = rawDeg % 360f;
            if (y < 0f) y += 360f;
            return (float)Math.Round(y, 1);
        }

        private static float ReadNetFloat(FieldInfo? field, object? target, float fallback)
        {
            if (field == null || target == null) return fallback;
            try
            {
                if (field.GetValue(target) is NetworkVariable<float> nv)
                {
                    return nv.Value;
                }
            }
            catch { }
            return fallback;
        }

        private static string ReadDamagesType(PlayerGaugesHandler? gauges)
        {
            if (FieldDamagesType == null || gauges == null) return "none";
            try
            {
                if (FieldDamagesType.GetValue(gauges) is NetworkVariable<DataConfig.DamagesType> nv)
                {
                    return nv.Value switch
                    {
                        DataConfig.DamagesType.Toxic => "toxic",
                        DataConfig.DamagesType.Lightning => "lightning",
                        _ => "none"
                    };
                }
            }
            catch { }
            return "none";
        }
    }
}
