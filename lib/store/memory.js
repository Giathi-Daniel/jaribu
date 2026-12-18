/**
 * In-process store for local development and tests. Same contract as the Redis store.
 * Values are strings; TTLs are honoured lazily on read.
 */
export function createMemoryStore({ now = () => Date.now() } = {}) {
  const data = new Map();

  const live = (key) => {
    const entry = data.get(key);
    if (entry && entry.expires && entry.expires <= now()) {
      data.delete(key);
      return undefined;
    }
    return entry;
  };
  const put = (key, value, ttl) => data.set(key, { value, expires: ttl ? now() + ttl * 1000 : live(key)?.expires ?? 0 });

  return {
    async get(key) {
      const entry = live(key);
      return typeof entry?.value === 'string' ? entry.value : null;
    },
    async set(key, value, ttl) {
      data.set(key, { value: String(value), expires: ttl ? now() + ttl * 1000 : 0 });
    },
    async setnx(key, value, ttl) {
      if (live(key)) return false;
      data.set(key, { value: String(value), expires: ttl ? now() + ttl * 1000 : 0 });
      return true;
    },
    async del(key) {
      data.delete(key);
    },
    async incr(key, ttl) {
      const next = Number(live(key)?.value ?? 0) + 1;
      put(key, String(next), live(key) ? 0 : ttl);
      return next;
    },
    async decr(key) {
      const entry = live(key);
      if (entry) entry.value = String(Number(entry.value) - 1);
    },
    async hincrby(key, field, by = 1) {
      const hash = live(key)?.value ?? {};
      hash[field] = (hash[field] ?? 0) + by;
      data.set(key, { value: hash, expires: 0 });
      return hash[field];
    },
    async hgetall(key) {
      return { ...(live(key)?.value ?? {}) };
    },
    async lpush(key, value) {
      const list = live(key)?.value ?? [];
      data.set(key, { value: [String(value), ...list], expires: 0 });
    },
    async lrange(key) {
      return [...(live(key)?.value ?? [])];
    },
    async lrem(key, value) {
      const entry = live(key);
      if (entry) entry.value = entry.value.filter((v) => v !== String(value));
    },
  };
}
