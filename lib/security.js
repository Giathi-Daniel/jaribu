import { Buffer } from 'node:buffer';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes

/** URL-safe random id with ~57 bits of entropy at length 10. */
export function randomId(length = 10) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Seller keys are shown once; only their hash is stored. */
export const newSellerKey = () => `jk_${randomBytes(24).toString('base64url')}`;

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Short-lived capability for one try-on: only the browser that started it can poll
 * or build on it, and only for an hour. Format: "<expiry>.<hmac>".
 */
export function createTryOnTokens(secret) {
  const mac = (id, exp) => createHmac('sha256', secret).update(`jaribu/tryon/v1:${id}:${exp}`).digest('base64url');
  return {
    sign(id, ttlSeconds = 3600, nowMs = Date.now()) {
      const exp = Math.floor(nowMs / 1000) + ttlSeconds;
      return `${exp}.${mac(id, exp)}`;
    },
    verify(id, token, nowMs = Date.now()) {
      const [exp, signature] = String(token ?? '').split('.');
      if (!/^\d{10}$/.test(exp ?? '') || Number(exp) < nowMs / 1000) return false;
      return safeEqual(mac(id, exp), signature ?? '');
    },
  };
}

/**
 * Trust the bytes, not the filename or Content-Type: only real JPEG/PNG get through.
 * @returns {'image/jpeg'|'image/png'|null}
 */
export function sniffImage(bytes) {
  if (bytes.length < 8) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return png.every((b, i) => bytes[i] === b) ? 'image/png' : null;
}
