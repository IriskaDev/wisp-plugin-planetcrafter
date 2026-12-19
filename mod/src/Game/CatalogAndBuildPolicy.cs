using System;
using System.Collections.Generic;
using System.Linq;
using SpaceCraft;
using WispPlanetCrafterBridge.Protocol;

namespace WispPlanetCrafterBridge.Game
{
    public sealed class BuildPolicyResult
    {
        public bool Allowed { get; }
        public string NormalizedId { get; }
        public string Reason { get; }

        public BuildPolicyResult(bool allowed, string normalizedId, string reason)
        {
            Allowed = allowed;
            NormalizedId = normalizedId;
            Reason = reason;
        }
    }

    public static class BuildPolicy
    {
        private static readonly string[] DenyPrefixes =
        {
            "Pod",
            "LivingCompartment",
            "Door",
            "Window",
            "Wall",
            "Roof",
            "Biodome",
            "Corridor",
            "Ladder",
            "Room",
            "GlassWall",
            "GlassDoor",
            "Dome"
        };

        private static readonly string[] DenyChineseKeywords =
        {
            "居住舱", "生活舱", "舱室", "房间", "房屋", "房子", "墙", "玻璃墙",
            "门", "玻璃门", "窗", "屋顶", "天花板", "生物穹顶", "穹顶", "走廊", "梯子", "基地舱"
        };

        private static readonly string[] AllowExactOrPrefix =
        {
            "FoundationGrid",
            "Foundation",
            "Floor",
            "Stairs",
            "Platform",
            "FoundationAngle",
            "WindTurbine",
            "SolarPanel",
            "NuclearReactor",
            "Container",
            "Chest",
            "Drill",
            "Heater",
            "Vegetube",
            "CraftStation",
            "Beacon",
            "WaterCollector",
            "OreExtractor",
            "FusionGenerator",
            "Locker",
            "Light"
        };

        public static BuildPolicyResult Validate(string rawItemId)
        {
            if (string.IsNullOrWhiteSpace(rawItemId))
            {
                return new BuildPolicyResult(false, string.Empty, "build_item_id_empty");
            }

            var trimmed = rawItemId.Trim();
            foreach (var kw in DenyChineseKeywords)
            {
                if (trimmed.Contains(kw, StringComparison.OrdinalIgnoreCase))
                {
                    return new BuildPolicyResult(false, trimmed, $"forbidden_housing_keyword:{kw}");
                }
            }

            var resolved = CatalogService.ResolveAlias(trimmed);

            foreach (var kw in DenyChineseKeywords)
            {
                if (resolved.Contains(kw, StringComparison.OrdinalIgnoreCase))
                {
                    return new BuildPolicyResult(false, resolved, $"forbidden_housing_keyword:{kw}");
                }
            }

            foreach (var prefix in DenyPrefixes)
            {
                if (trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
                    resolved.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    return new BuildPolicyResult(false, resolved, $"forbidden_structure_prefix:{prefix}");
                }
            }

            foreach (var allowed in AllowExactOrPrefix)
            {
                if (resolved.Equals(allowed, StringComparison.OrdinalIgnoreCase) ||
                    resolved.StartsWith(allowed, StringComparison.OrdinalIgnoreCase))
                {
                    return new BuildPolicyResult(true, resolved, "allowed_outdoor_structure");
                }
            }

            return new BuildPolicyResult(false, resolved, $"not_in_outdoor_build_allowlist:{resolved}");
        }
    }

    public static class CatalogService
    {
        private static readonly Dictionary<string, string> Aliases = new(StringComparer.OrdinalIgnoreCase)
        {
            // Resources
            ["铁"] = "Iron",
            ["iron"] = "Iron",
            ["钛"] = "Titanium",
            ["titanium"] = "Titanium",
            ["硅"] = "Silicon",
            ["silicon"] = "Silicon",
            ["镁"] = "Magnesium",
            ["magnesium"] = "Magnesium",
            ["钴"] = "Cobalt",
            ["cobalt"] = "Cobalt",
            ["冰"] = "Ice",
            ["ice"] = "Ice",
            ["铝"] = "Aluminium",
            ["aluminum"] = "Aluminium",
            ["aluminium"] = "Aluminium",
            ["铱"] = "Iridium",
            ["iridium"] = "Iridium",
            ["铀"] = "Uranim",
            ["uranium"] = "Uranim",
            ["uranim"] = "Uranim",
            ["锇"] = "Osmium",
            ["osmium"] = "Osmium",
            ["超级合金"] = "Alloy",
            ["合金"] = "Alloy",
            ["alloy"] = "Alloy",
            ["superalloy"] = "Alloy",
            ["硫"] = "Sulfur",
            ["sulfur"] = "Sulfur",
            ["沸石"] = "Zeolite",
            ["zeolite"] = "Zeolite",
            ["脉冲星石英"] = "PulsarQuartz",
            ["黑曜石"] = "Obsidian",
            ["obsidian"] = "Obsidian",
            // Consumables
            ["氧气胶囊"] = "OxygenCapsule1",
            ["氧气瓶"] = "OxygenCapsule1",
            ["oxygen capsule"] = "OxygenCapsule1",
            ["oxygencapsule"] = "OxygenCapsule1",
            ["水瓶"] = "WaterBottle1",
            ["水"] = "WaterBottle1",
            ["water bottle"] = "WaterBottle1",
            ["water"] = "WaterBottle1",
            ["太空食品"] = "astrofood",
            ["食物"] = "astrofood",
            ["口粮"] = "astrofood",
            ["food"] = "astrofood",
            ["astrofood"] = "astrofood",
            // Outdoor structures
            ["地基"] = "FoundationGrid",
            ["网格地基"] = "FoundationGrid",
            ["foundation"] = "FoundationGrid",
            ["foundationgrid"] = "FoundationGrid",
            ["地板"] = "Floor",
            ["floor"] = "Floor",
            ["楼梯"] = "Stairs",
            ["stairs"] = "Stairs",
            ["平台"] = "Platform",
            ["platform"] = "Platform",
            ["风力发电机"] = "WindTurbine1",
            ["风电"] = "WindTurbine1",
            ["wind turbine"] = "WindTurbine1",
            ["windturbine"] = "WindTurbine1",
            ["太阳能"] = "SolarPanel1",
            ["太阳能板"] = "SolarPanel1",
            ["solar"] = "SolarPanel1",
            ["solar panel"] = "SolarPanel1",
            ["solarpanel"] = "SolarPanel1",
            ["核反应堆"] = "NuclearReactor1",
            ["nuclear reactor"] = "NuclearReactor1",
            ["聚变发电机"] = "FusionGenerator1",
            ["fusion generator"] = "FusionGenerator1",
            ["储物箱"] = "Container1",
            ["箱子"] = "Container1",
            ["container"] = "Container1",
            ["chest"] = "Container1",
            ["储物柜"] = "Locker1",
            ["locker"] = "Locker1",
            ["钻机"] = "Drill0",
            ["drill"] = "Drill0",
            ["加热器"] = "Heater1",
            ["heater"] = "Heater1",
            ["造氧管"] = "Vegetube1",
            ["植物管"] = "Vegetube1",
            ["vegetube"] = "Vegetube1",
            ["合成站"] = "CraftStation1",
            ["工作台"] = "CraftStation1",
            ["craft station"] = "CraftStation1",
            ["craftstation"] = "CraftStation1",
            ["信标"] = "Beacon",
            ["beacon"] = "Beacon",
            ["集水器"] = "WaterCollector1",
            ["water collector"] = "WaterCollector1",
            ["采矿机"] = "OreExtractor1",
            ["ore extractor"] = "OreExtractor1",
            ["灯"] = "Light1",
            ["light"] = "Light1"
        };

        public static string ResolveAlias(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return string.Empty;
            }
            var trimmed = raw.Trim();
            if (Aliases.TryGetValue(trimmed, out var mapped))
            {
                return mapped;
            }
            return trimmed;
        }

        public static string GetLocalizedName(Group? group)
        {
            if (group == null) return string.Empty;
            var id = group.GetId();
            if (string.IsNullOrEmpty(id)) return string.Empty;
            try
            {
                var localized = Localization.GetLocalizedString("Group_name_" + id);
                if (!string.IsNullOrWhiteSpace(localized) && !localized.StartsWith("Group_name_", StringComparison.Ordinal))
                {
                    return localized;
                }
            }
            catch
            {
                // Ignore localization fallback errors.
            }
            return id;
        }

        public static string GetLocalizedStage(string? terraId)
        {
            if (string.IsNullOrWhiteSpace(terraId)) return string.Empty;
            try
            {
                var localized = Localization.GetLocalizedString("TerraformStage_" + terraId);
                if (!string.IsNullOrWhiteSpace(localized) && !localized.StartsWith("TerraformStage_", StringComparison.Ordinal))
                {
                    return localized;
                }
            }
            catch
            {
                // Fallback to raw ID.
            }
            return terraId;
        }

        public static Group? FindGroup(string? rawIdOrAlias)
        {
            if (string.IsNullOrWhiteSpace(rawIdOrAlias)) return null;
            var normalized = ResolveAlias(rawIdOrAlias);

            try
            {
                var direct = GroupsHandler.GetGroupViaId(normalized);
                if (direct != null) return direct;

                var all = GroupsHandler.GetAllGroups();
                if (all == null) return null;

                // 1. Exact ID case-insensitive match
                foreach (var g in all)
                {
                    if (g != null && string.Equals(g.GetId(), normalized, StringComparison.OrdinalIgnoreCase))
                    {
                        return g;
                    }
                }

                // 2. Exact localized name match
                foreach (var g in all)
                {
                    if (g == null) continue;
                    var name = GetLocalizedName(g);
                    if (string.Equals(name, rawIdOrAlias.Trim(), StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(name, normalized, StringComparison.OrdinalIgnoreCase))
                    {
                        return g;
                    }
                }
            }
            catch
            {
                // GroupsHandler may not be initialized on main menu.
            }
            return null;
        }

        public static bool IsUnlocked(Group group)
        {
            try
            {
                if (UnlockedGroupsHandler.Instance != null)
                {
                    return UnlockedGroupsHandler.Instance.IsGloballyUnlocked(group);
                }
                return group.GetIsGloballyUnlocked();
            }
            catch
            {
                return group.GetIsGloballyUnlocked();
            }
        }

        public static List<CatalogEntryDto> QueryCatalog(string query, int limit, bool unlockedOnly)
        {
            var results = new List<CatalogEntryDto>();
            List<Group>? allGroups;
            try
            {
                allGroups = GroupsHandler.GetAllGroups();
            }
            catch
            {
                return results;
            }
            if (allGroups == null) return results;

            var q = (query ?? string.Empty).Trim();
            var resolvedQ = ResolveAlias(q);
            var maxCount = Math.Max(1, Math.Min(limit <= 0 ? 15 : limit, 50));

            foreach (var group in allGroups)
            {
                if (group == null) continue;
                var id = group.GetId() ?? string.Empty;
                if (string.IsNullOrEmpty(id)) continue;

                var unlocked = IsUnlocked(group);
                if (unlockedOnly && !unlocked) continue;

                var displayName = GetLocalizedName(group);
                if (!string.IsNullOrEmpty(q))
                {
                    var match =
                        id.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                        id.Contains(resolvedQ, StringComparison.OrdinalIgnoreCase) ||
                        displayName.Contains(q, StringComparison.OrdinalIgnoreCase);
                    if (!match) continue;
                }

                var isConstructible = group is GroupConstructible;
                var category = string.Empty;
                var craftableIn = new List<string>();
                if (group is GroupConstructible gc)
                {
                    category = gc.GetGroupCategory().ToString();
                }
                else if (group is GroupItem gi)
                {
                    category = gi.GetItemCategory().ToString();
                    var list = gi.GetCraftableInList();
                    if (list != null)
                    {
                        foreach (var c in list)
                        {
                            if (c != DataConfig.CraftableIn.Null)
                            {
                                craftableIn.Add(c.ToString());
                            }
                        }
                    }
                }

                var recipeItems = new List<InventoryItemDto>();
                var recipe = group.GetRecipe();
                if (recipe != null)
                {
                    var ingredients = recipe.GetIngredientsGroupInRecipe();
                    if (ingredients != null)
                    {
                        foreach (var grp in ingredients.Where(x => x != null).GroupBy(x => x.GetId()))
                        {
                            var sample = grp.First();
                            recipeItems.Add(new InventoryItemDto
                            {
                                ItemId = sample.GetId(),
                                DisplayName = GetLocalizedName(sample),
                                Count = grp.Count()
                            });
                        }
                    }
                }

                var allowedToBuild = isConstructible && BuildPolicy.Validate(id).Allowed;

                results.Add(new CatalogEntryDto
                {
                    Id = id,
                    DisplayName = displayName,
                    Kind = isConstructible ? "constructible" : "item",
                    Category = category,
                    Unlocked = unlocked,
                    AllowedToBuild = allowedToBuild,
                    CraftableIn = craftableIn,
                    Recipe = recipeItems
                });
            }

            // Rank exact match first, then unlocked, then id alphabetical
            return results
                .OrderByDescending(e => string.Equals(e.Id, resolvedQ, StringComparison.OrdinalIgnoreCase) ||
                                        string.Equals(e.DisplayName, q, StringComparison.OrdinalIgnoreCase))
                .ThenByDescending(e => e.Unlocked)
                .ThenBy(e => e.Id, StringComparer.OrdinalIgnoreCase)
                .Take(maxCount)
                .ToList();
        }
    }
}
