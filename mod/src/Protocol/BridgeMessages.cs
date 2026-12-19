using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json.Serialization;

namespace WispPlanetCrafterBridge.Protocol
{
    public static class BridgeJson
    {
        public static readonly JsonSerializerSettings Settings = new()
        {
            ContractResolver = new CamelCasePropertyNamesContractResolver(),
            NullValueHandling = NullValueHandling.Ignore,
            Formatting = Formatting.None
        };

        public static string Serialize(object value) => JsonConvert.SerializeObject(value, Settings);

        public static T? Deserialize<T>(string json) => JsonConvert.DeserializeObject<T>(json, Settings);
    }

    public static class BridgeProtocolConstants
    {
        public const int ProtocolVersion = 1;
        public const string ProtocolMinor = "1.1";
        public const string BridgeVersion = "0.2.0";
        public const string PluginId = "wisp-plugin-planetcrafter";
        public const string DefaultHost = "127.0.0.1";
        public const int DefaultPort = 29480;
        public const string WebSocketPath = "/wisp-pc-bridge";

        public static readonly string[] Methods =
        {
            "hello",
            "spawn_companion",
            "despawn_companion",
            "observe",
            "say",
            "move_to",
            "follow_player",
            "gather_resource",
            "transfer_storage",
            "craft_item",
            "build_structure",
            "use_item",
            "query_catalog",
            "capture_vision",
            "stop_action"
        };

        public static readonly string[] Events =
        {
            "snapshot",
            "chat",
            "vitals_alert",
            "action_progress",
            "action_done",
            "companion_died",
            "host_closing"
        };
    }

    public sealed class RequestEnvelope
    {
        public string Type { get; set; } = "request";
        public string Id { get; set; } = string.Empty;
        public string EntityId { get; set; } = string.Empty;
        public string Method { get; set; } = string.Empty;
        public JObject Params { get; set; } = new();
    }

    public sealed class ResponseEnvelope
    {
        public string Type { get; set; } = "response";
        public string Id { get; set; } = string.Empty;
        public bool Ok { get; set; }
        public object? Data { get; set; }
        public BridgeError? Error { get; set; }

        public static ResponseEnvelope Success(string id, object? data = null) => new()
        {
            Id = id,
            Ok = true,
            Data = data
        };

        public static ResponseEnvelope Fail(string id, string code, string message) => new()
        {
            Id = id,
            Ok = false,
            Error = new BridgeError { Code = code, Message = message }
        };
    }

    public sealed class BridgeError
    {
        public string Code { get; set; } = "error";
        public string Message { get; set; } = string.Empty;
    }

    public sealed class EventEnvelope
    {
        public string Type { get; set; } = "event";
        public string Event { get; set; } = string.Empty;
        public string? EntityId { get; set; }
        public object Payload { get; set; } = new { };

        public static EventEnvelope Create(string eventName, object payload, string? entityId = null) => new()
        {
            Event = eventName,
            EntityId = entityId,
            Payload = payload
        };
    }

    public sealed class Vec3Dto
    {
        public float X { get; set; }
        public float Y { get; set; }
        public float Z { get; set; }

        public static Vec3Dto FromUnity(UnityEngine.Vector3 v) => new()
        {
            X = (float)Math.Round(v.x, 2),
            Y = (float)Math.Round(v.y, 2),
            Z = (float)Math.Round(v.z, 2)
        };

        public UnityEngine.Vector3 ToUnity() => new(X, Y, Z);
    }

    public sealed class VitalsDto
    {
        public float Oxygen { get; set; }
        public float MaxOxygen { get; set; }
        public float Thirst { get; set; }
        public float MaxThirst { get; set; }
        public float Health { get; set; }
        public float MaxHealth { get; set; }
        public bool InHabitat { get; set; }
        public bool InWater { get; set; }
        public bool OnGround { get; set; }
        public Vec3Dto Position { get; set; } = new();
        public float YawDeg { get; set; }

        // Protocol v1.1 optional fields
        public float? Damages { get; set; }
        public float? MaxDamages { get; set; }
        public string? DamagesType { get; set; } // "none" | "toxic" | "lightning"
        public int? SkinIndex { get; set; }
        public bool? AutoShelterActive { get; set; }
    }

    public sealed class TerraformingDto
    {
        public double Ti { get; set; }
        public string StageLabel { get; set; } = string.Empty;
        public double OxygenPpt { get; set; }
        public double HeatNk { get; set; }
        public double PressureNpa { get; set; }
        public double BiomassG { get; set; }
        public float PowerProduced { get; set; }
        public float PowerConsumed { get; set; }
        public bool Blackout { get; set; }

        // Protocol v1.1 optional fields
        public string? NextStageLabel { get; set; }
        public double? NextStageCompletion { get; set; }
        public double? Purification { get; set; }
        public double? MagneticStabilization { get; set; }
    }

    public sealed class InventoryItemDto
    {
        public string ItemId { get; set; } = string.Empty;
        public string DisplayName { get; set; } = string.Empty;
        public int Count { get; set; }
    }

    public sealed class NearbyResourceDto
    {
        public string Handle { get; set; } = string.Empty;
        public string ItemId { get; set; } = string.Empty;
        public string DisplayName { get; set; } = string.Empty;
        public float Distance { get; set; }
        public Vec3Dto Position { get; set; } = new();
        public bool Extractable { get; set; }
    }

    public sealed class NearbyContainerDto
    {
        public string Handle { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public float Distance { get; set; }
        public Vec3Dto Position { get; set; } = new();
        public int TotalSlots { get; set; }
        public int UsedSlots { get; set; }
        public List<InventoryItemDto>? PreviewItems { get; set; }
    }

    public sealed class NearbyPlayerDto
    {
        public string Name { get; set; } = string.Empty;
        public bool IsHost { get; set; }
        public bool IsCompanion { get; set; }
        public float Distance { get; set; }
        public Vec3Dto Position { get; set; } = new();
        public bool InHabitat { get; set; }
    }

    public sealed class NearbyStructureDto
    {
        public string Handle { get; set; } = string.Empty;
        public string GroupId { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public float Distance { get; set; }
        public Vec3Dto Position { get; set; } = new();
    }

    public sealed class ActiveActionDto
    {
        public string Kind { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public string? Progress { get; set; }
    }

    public sealed class WorldSnapshot
    {
        public long CapturedAtMs { get; set; }
        public string SaveName { get; set; } = string.Empty;
        public string PlanetId { get; set; } = string.Empty;
        public bool IsRainingMeteor { get; set; }
        public float? DayTimeNormalized { get; set; }
        public string? WeatherLabel { get; set; }
        public ActiveActionDto? ActiveAction { get; set; }
        public VitalsDto Vitals { get; set; } = new();
        public TerraformingDto Terraforming { get; set; } = new();
        public int BackpackCapacity { get; set; }
        public List<InventoryItemDto> Backpack { get; set; } = new();
        public List<NearbyPlayerDto> NearbyPlayers { get; set; } = new();
        public List<NearbyResourceDto> NearbyResources { get; set; } = new();
        public List<NearbyContainerDto> NearbyContainers { get; set; } = new();
        public List<NearbyStructureDto> NearbyStructures { get; set; } = new();
    }

    public sealed class CatalogEntryDto
    {
        public string Id { get; set; } = string.Empty;
        public string DisplayName { get; set; } = string.Empty;
        public string Kind { get; set; } = "item"; // "item" | "constructible"
        public string Category { get; set; } = string.Empty;
        public bool Unlocked { get; set; }
        public bool AllowedToBuild { get; set; }
        public List<string> CraftableIn { get; set; } = new();
        public List<InventoryItemDto> Recipe { get; set; } = new();
    }

    public sealed class ChatEventPayload
    {
        public string SenderName { get; set; } = string.Empty;
        public bool IsHost { get; set; }
        public bool? IsCompanion { get; set; }
        public string Text { get; set; } = string.Empty;
        public long SentAtMs { get; set; }
    }

    public sealed class VitalsAlertPayload
    {
        public string Kind { get; set; } = string.Empty;
        public string Message { get; set; } = string.Empty;
        public bool? AutoShelter { get; set; }
    }

    public sealed class ActionProgressPayload
    {
        public string Method { get; set; } = string.Empty;
        public string? ActionId { get; set; }
        public string Status { get; set; } = string.Empty;
        public string Message { get; set; } = string.Empty;
        public string? Progress { get; set; }
    }

    public sealed class ActionDonePayload
    {
        public string Method { get; set; } = string.Empty;
        public string? ActionId { get; set; }
        public bool Ok { get; set; }
        public string? Reason { get; set; }
        public string? Summary { get; set; }
        public int? PickedUp { get; set; }
        public string? ItemId { get; set; }
        public bool? Built { get; set; }
    }
}
