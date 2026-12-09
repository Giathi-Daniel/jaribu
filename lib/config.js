import { randomBytes } from 'node:crypto';

const int = (name, fallback) => {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

if (isProduction && !process.env.TOKEN_SECRET) {
  throw new Error('TOKEN_SECRET must be set in production (32+ random characters).');
}

/**
 * All runtime settings in one place. Limits protect a finite credit budget:
 * buyers on mobile networks often share one IP, so the per-device limit is
 * tight and the per-IP limit is loose, with shop and global caps as backstops.
 */
export const config = Object.freeze({
  isProduction,
  clothsyKey: process.env.CLOTHSY_API_KEY?.trim() || null,
  tokenSecret: process.env.TOKEN_SECRET || randomBytes(32).toString('hex'),
  demoSellerKey: process.env.DEMO_SELLER_KEY || null,
  redis: {
    url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || null,
    token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || null,
  },
  limits: {
    tryonsPerDeviceHour: int('TRYONS_PER_DEVICE_HOUR', 4),
    tryonsPerDeviceDay: int('TRYONS_PER_DEVICE_DAY', 10),
    tryonsPerIpDay: int('TRYONS_PER_IP_DAY', 30),
    tryonsPerShopDay: int('TRYONS_PER_SHOP_DAY', 25),
    tryonsGlobalDay: int('TRYONS_GLOBAL_DAY', 40),
    shopsPerIpDay: int('SHOPS_PER_IP_DAY', 3),
    itemsPerShopDay: int('ITEMS_PER_SHOP_DAY', 40),
    requestsPerIpMinute: int('REQUESTS_PER_IP_MINUTE', 120),
    loginsPerIpWindow: int('LOGINS_PER_IP_15MIN', 10),
    creditReserve: int('CREDIT_RESERVE', 5),
  },
  maxUploadBytes: 4 * 1024 * 1024,
  maxRequestBytes: 6 * 1024 * 1024,
  resultCacheSeconds: 23 * 3600, // Clothsy result URLs live 24 h
  imageIdCacheSeconds: 23 * 3600, // uploaded image ids live 24 h
});
