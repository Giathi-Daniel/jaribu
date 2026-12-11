import { createMemoryStore } from './memory.js';
import { createUpstashStore } from './upstash.js';

/** Redis when configured, memory otherwise. Production refuses memory: data would vanish between requests. */
export function createStore(config) {
  if (config.redis.url && config.redis.token) return createUpstashStore(config.redis);
  if (config.isProduction) throw new Error('Redis is not configured. Set KV_REST_API_URL and KV_REST_API_TOKEN (Upstash).');
  return createMemoryStore();
}

/** JSON helpers shared by every module that stores records. */
export const readJson = async (s, key) => {
  const raw = await s.get(key);
  return raw ? JSON.parse(raw) : null;
};
export const writeJson = (s, key, value, ttl) => s.set(key, JSON.stringify(value), ttl);
