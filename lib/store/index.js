import { config } from '../config.js';
import { createMemoryStore } from './memory.js';
import { createUpstashStore } from './upstash.js';

let store;

/** Redis when configured, memory otherwise. Production refuses to run on memory: data would vanish between requests. */
export function getStore() {
  if (store) return store;
  if (config.redis.url && config.redis.token) {
    store = createUpstashStore(config.redis);
  } else if (config.isProduction) {
    throw new Error('Redis is not configured. Add Upstash Redis (KV_REST_API_URL / KV_REST_API_TOKEN).');
  } else {
    store = createMemoryStore();
  }
  return store;
}

/** JSON helpers shared by every module that stores records. */
export const readJson = async (s, key) => {
  const raw = await s.get(key);
  return raw ? JSON.parse(raw) : null;
};
export const writeJson = (s, key, value, ttl) => s.set(key, JSON.stringify(value), ttl);
