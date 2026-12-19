using System;
using System.Collections.Generic;

namespace WispPlanetCrafterBridge.Game
{
    /// <summary>
    /// 30s TTL mutex preventing two AI companions from claiming the same resource node concurrently.
    /// </summary>
    public sealed class ResourceLeaseTable
    {
        private readonly TimeSpan _ttl = TimeSpan.FromSeconds(30);
        private readonly object _lock = new();
        private readonly Dictionary<string, Lease> _leases = new(StringComparer.Ordinal);

        private sealed class Lease
        {
            public string OwnerEntityId { get; set; } = string.Empty;
            public DateTime ExpiresAtUtc { get; set; }
        }

        public bool TryAcquire(string handle, string entityId)
        {
            if (string.IsNullOrWhiteSpace(handle) || string.IsNullOrWhiteSpace(entityId)) return false;
            var now = DateTime.UtcNow;
            lock (_lock)
            {
                PruneLocked(now);
                if (_leases.TryGetValue(handle, out var existing))
                {
                    if (!string.Equals(existing.OwnerEntityId, entityId, StringComparison.Ordinal))
                    {
                        return false;
                    }
                    existing.ExpiresAtUtc = now + _ttl;
                    return true;
                }
                _leases[handle] = new Lease
                {
                    OwnerEntityId = entityId,
                    ExpiresAtUtc = now + _ttl
                };
                return true;
            }
        }

        public void Release(string handle, string entityId)
        {
            if (string.IsNullOrWhiteSpace(handle)) return;
            lock (_lock)
            {
                if (_leases.TryGetValue(handle, out var existing) &&
                    string.Equals(existing.OwnerEntityId, entityId, StringComparison.Ordinal))
                {
                    _leases.Remove(handle);
                }
            }
        }

        public void ReleaseAllForEntity(string entityId)
        {
            if (string.IsNullOrWhiteSpace(entityId)) return;
            lock (_lock)
            {
                var toRemove = new List<string>();
                foreach (var kv in _leases)
                {
                    if (string.Equals(kv.Value.OwnerEntityId, entityId, StringComparison.Ordinal))
                    {
                        toRemove.Add(kv.Key);
                    }
                }
                foreach (var k in toRemove) _leases.Remove(k);
            }
        }

        public bool IsLeasedByOther(string handle, string entityId)
        {
            if (string.IsNullOrWhiteSpace(handle)) return false;
            var now = DateTime.UtcNow;
            lock (_lock)
            {
                PruneLocked(now);
                return _leases.TryGetValue(handle, out var existing) &&
                       !string.Equals(existing.OwnerEntityId, entityId, StringComparison.Ordinal);
            }
        }

        private void PruneLocked(DateTime now)
        {
            List<string>? expired = null;
            foreach (var kv in _leases)
            {
                if (kv.Value.ExpiresAtUtc <= now)
                {
                    expired ??= new List<string>();
                    expired.Add(kv.Key);
                }
            }
            if (expired != null)
            {
                foreach (var k in expired) _leases.Remove(k);
            }
        }
    }
}
