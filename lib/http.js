import { config } from './config.js';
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
export const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Seller key missing or invalid.');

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

/** Buyers behind the same mobile-network NAT share this, so it is only ever a loose limit key. */
export function clientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  return (forwarded?.split(',')[0] || request.headers.get('x-real-ip') || 'local').trim();
}

/** Random per-browser id sent by the app; never trusted alone, always paired with IP/shop/global caps. */
export function deviceId(request) {
  const id = request.headers.get('x-device-id') ?? '';
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : null;
}

export async function readJsonBody(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw badRequest('Expected JSON.');
  try {
    return await request.json();
  } catch {
    throw badRequest('Malformed JSON.');
  }
}

export async function readForm(request) {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > config.maxRequestBytes) throw new HttpError(413, 'IMAGE_TOO_LARGE', 'Please upload a photo under 4 MB.');
  if (!request.headers.get('content-type')?.includes('multipart/form-data')) throw badRequest('Expected a form upload.');
  try {
    return await request.formData();
  } catch {
    throw badRequest('Could not read the upload.');
  }
}

/** Pulls a photo out of a form and verifies it is a real JPEG/PNG under the size limit. */
export async function readPhoto(form, field = 'photo') {
  const file = form.get(field);
  if (!file || typeof file === 'string') throw badRequest('Please add a photo.', 'PHOTO_REQUIRED');
  if (file.size > config.maxUploadBytes) throw new HttpError(413, 'IMAGE_TOO_LARGE', 'Please upload a photo under 4 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) throw badRequest('Please upload a JPEG or PNG photo.', 'UNSUPPORTED_IMAGE');
  return { bytes, type };
}
