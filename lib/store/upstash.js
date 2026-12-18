/**
 * Redis store over Upstash's REST API (what Vercel's marketplace Redis provides).
 * Plain fetch, no SDK: one less dependency in the request path.
 */
export function createUpstashStore({ url, token, fetchImpl = fetch }) {
  const base = url.replace(/\/+$/, '');

  async function call(path, body) {
    const res = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.error) throw new Error(`Redis error: ${data?.error ?? res.status}`);
    return data;
  }

  const command = async (...args) => (await call('', args)).result;
  const pipeline = async (...commands) => (await call('/pipeline', commands)).map((r) => {
    if (r.error) throw new Error(`Redis error: ${r.error}`);
    return r.result;
  });

  return {
    get: (key) => command('GET', key),
    set: (key, value, ttl) => (ttl ? command('SET', key, String(value), 'EX', ttl) : command('SET', key, String(value))),
    setnx: async (key, value, ttl) => (await command(...['SET', key, String(value), 'NX'], ...(ttl ? ['EX', ttl] : []))) === 'OK',
    del: (key) => command('DEL', key),
    async incr(key, ttl) {
      const [, value] = await pipeline(['SET', key, '0', 'EX', ttl, 'NX'], ['INCR', key]);
      return Number(value);
    },
    decr: (key) => command('DECR', key),
    hincrby: async (key, field, by = 1) => Number(await command('HINCRBY', key, field, by)),
    async hgetall(key) {
      const flat = (await command('HGETALL', key)) ?? [];
      const out = {};
      for (let i = 0; i < flat.length; i += 2) out[flat[i]] = Number(flat[i + 1]);
      return out;
    },
    lpush: (key, value) => command('LPUSH', key, String(value)),
    lrange: async (key) => (await command('LRANGE', key, 0, -1)) ?? [],
    lrem: (key, value) => command('LREM', key, 0, String(value)),
  };
}
