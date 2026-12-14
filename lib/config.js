import { randomBytes } from 'node:crypto';

/** Fixed limits that are part of the design rather than deployment settings. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 6 * 1024 * 1024;
export const RESULT_CACHE_SECONDS = 23 * 3600; // Clothsy result URLs live 24 h
export const IMAGE_ID_CACHE_SECONDS = 23 * 3600; // uploaded image ids live 24 h

const trimSlash = (url) => String(url ?? '').trim().replace(/\/+$/, '');

/**
 * Settings built from an environment object: `process.env` in Node,
 * the bindings object in a Cloudflare Worker. Nothing reads globals.
 *
 * Limits protect a finite credit budget: buyers on mobile networks often share
 * one IP, so the per-device limit is tight and the per-IP limit is loose, with
 * shop and global caps as backstops.
 */
export function createConfig(env = {}) {
  const int = (name, fallback) => {
    const value = Number.parseInt(env[name] ?? '', 10);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  const isProduction = env.JARIBU_ENV === 'production' || env.NODE_ENV === 'production';
  if (isProduction && !(env.TOKEN_SECRET?.length >= 32)) {
    throw new Error('TOKEN_SECRET must be set to 32+ random characters in production.');
  }

  return Object.freeze({
    isProduction,
    clothsyKey: env.CLOTHSY_API_KEY?.trim() || null,
    tokenSecret: env.TOKEN_SECRET || randomBytes(32).toString('hex'),
    demoSellerKey: env.DEMO_SELLER_KEY || null,
    demoWhatsapp: env.DEMO_WHATSAPP || null,
    /** "label:code,label:code". Set = live generation needs a code; empty = open (dev, demo). */
    accessCodes: env.ACCESS_CODES || '',
    /** Where the static site lives (GitHub Pages), e.g. https://user.github.io/jaribu. Empty = same origin. */
    siteUrl: trimSlash(env.PUBLIC_SITE_URL),
    /** Public origin of this API, used for absolute image links. Empty = same origin. */
    apiUrl: trimSlash(env.PUBLIC_API_URL),
    /** Browser origins allowed to call the API cross-origin (CORS). Empty = same-origin only. */
    allowedOrigins: String(env.ALLOWED_ORIGINS ?? '').split(',').map((o) => trimSlash(o).toLowerCase()).filter(Boolean),
    /** Header carrying the real client IP. On Cloudflare only cf-connecting-ip is trustworthy. */
    ipHeader: (env.IP_HEADER || 'x-forwarded-for').toLowerCase(),
    redis: {
      url: env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || null,
      token: env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || null,
    },
    limits: Object.freeze({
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
      generationsPerCodeDay: int('GENERATIONS_PER_CODE_DAY', 15),
      accessAttemptsPerIpHour: int('ACCESS_ATTEMPTS_PER_IP_HOUR', 20),
    }),
  });
}
