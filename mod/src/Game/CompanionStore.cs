using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace WispPlanetCrafterBridge.Game
{
    public sealed class CompanionStoreEntry
    {
        public int InventoryId { get; set; }
        public int SkinIndex { get; set; }
    }

    public sealed class CompanionStore
    {
        private readonly string _filePath;
        private readonly object _lock = new();
        private Dictionary<string, CompanionStoreEntry> _entries = new(StringComparer.OrdinalIgnoreCase);

        public CompanionStore(string configDir)
        {
            _filePath = Path.Combine(configDir, "WispPlanetCrafterBridge.companions.json");
            Load();
        }

        private static string MakeKey(string saveName, string username) =>
            $"{(saveName ?? string.Empty).Trim()}::{(username ?? string.Empty).Trim()}";

        public CompanionStoreEntry? Get(string saveName, string username)
        {
            lock (_lock)
            {
                return _entries.TryGetValue(MakeKey(saveName, username), out var entry) ? entry : null;
            }
        }

        public void Set(string saveName, string username, int inventoryId, int skinIndex)
        {
            lock (_lock)
            {
                _entries[MakeKey(saveName, username)] = new CompanionStoreEntry
                {
                    InventoryId = inventoryId,
                    SkinIndex = skinIndex
                };
                SaveLocked();
            }
        }

        private void Load()
        {
            lock (_lock)
            {
                try
                {
                    if (!File.Exists(_filePath)) return;
                    var json = File.ReadAllText(_filePath);
                    var loaded = JsonConvert.DeserializeObject<Dictionary<string, CompanionStoreEntry>>(json);
                    if (loaded != null)
                    {
                        _entries = new Dictionary<string, CompanionStoreEntry>(loaded, StringComparer.OrdinalIgnoreCase);
                    }
                }
                catch
                {
                    _entries = new Dictionary<string, CompanionStoreEntry>(StringComparer.OrdinalIgnoreCase);
                }
            }
        }

        private void SaveLocked()
        {
            try
            {
                var dir = Path.GetDirectoryName(_filePath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                var json = JsonConvert.SerializeObject(_entries, Formatting.Indented);
                File.WriteAllText(_filePath, json);
            }
            catch
            {
                // Ignore persistence IO failures; companion still functions in-memory.
            }
        }
    }
}
