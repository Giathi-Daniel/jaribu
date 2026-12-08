import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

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

/** Signed handle for a try-on, so one buyer can't poll another buyer's result by guessing ids. */
export const signTryOn = (id) => createHmac('sha256', config.tokenSecret).update(`tryon:${id}`).digest('base64url');
export const verifyTryOn = (id, token) => typeof token === 'string' && safeEqual(signTryOn(id), token);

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
