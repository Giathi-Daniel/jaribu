import { MAX_UPLOAD_BYTES } from './config.js';
import { sniffImage } from './security.js';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST') => new HttpError(400, code, message);
export const notFound = (what = 'Not found') => new HttpError(404, 'NOT_FOUND', what);
export const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Please sign in to your studio again.');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
};

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers },
  });
}

export function errorResponse(error) {
  if (error instanceof HttpError) return json({ error: error.message, code: error.code, ...error.extra }, error.status);
  console.error(error);
  return json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' }, 500);
}

/**
 * The caller's IP, from the one header the platform guarantees. On Cloudflare that is
 * cf-connecting-ip, set by the edge and impossible to spoof; X-Forwarded-For can be
 * sent by anyone and is only used where a trusted proxy overwrites it (local dev).
 * Buyers behind one mobile-network NAT share an IP, so it is only ever a loose limit key.
 */
export function clientIp(request, header = 'x-forwarded-for') {
  const value = request.headers.get(header);
  return (value?.split(',')[0] || 'unknown').trim();
}

/** Random per-browser id sent by the app; never trusted alone, always paired with IP/shop/global caps. */
export function deviceId(request) {
  const id = request.headers.get('x-device-id') ?? '';
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : null;
}

/** Pulls a photo out of a form and verifies it is a real JPEG/PNG under the size limit. */
export async function readPhoto(form, field = 'photo') {
  const file = form.get(field);
  if (!file || typeof file === 'string') throw badRequest('Please add a photo.', 'PHOTO_REQUIRED');
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, 'IMAGE_TOO_LARGE', 'Please upload a photo under 4 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) throw badRequest('Please upload a JPEG or PNG photo.', 'UNSUPPORTED_IMAGE');
  return { bytes, type };
}
