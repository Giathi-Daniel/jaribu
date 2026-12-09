import { HttpError, clientIp, deviceId, errorResponse, json, notFound, readPhoto, unauthorized } from '../http.js';
import { consume, perMinute } from '../limits.js';
import { object, validate } from './schema.js';

/** Everything else (TRACE, PUT, OPTIONS, CONNECT, …) is refused before routing. No CORS: the API is same-origin only. */
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'DELETE']);
const DEFAULT_JSON_BYTES = 16 * 1024;

/** "/items/{id}/reserve" → matcher returning { id } or null. */
function compile(template) {
  const names = [];
  const re = new RegExp(`^${template.replace(/\{(\w+)\}/g, (_, name) => (names.push(name), '([^/]+)'))}$`);
  return (path) => {
    const m = re.exec(path);
    return m ? Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) : null;
  };
}

function ensureValid(schema, input, coerce) {
  const { value, errors } = validate(schema, input, { coerce });
  if (errors.length) throw new HttpError(400, 'VALIDATION_FAILED', 'Please check the highlighted fields.', { details: errors });
  return value;
}

function requireContentType(request, expected) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith(expected)) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', `Expected ${expected}.`);
  }
}

function checkDeclaredSize(request, maxBytes) {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > maxBytes) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request is too large.');
}

async function readJsonBody(request, route) {
  requireContentType(request, 'application/json');
  const maxBytes = route.maxBytes ?? DEFAULT_JSON_BYTES;
  checkDeclaredSize(request, maxBytes);
  const text = await request.text();
  if (Buffer.byteLength(text) > maxBytes) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request is too large.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'MALFORMED_JSON', 'Malformed JSON.');
  }
  return ensureValid(route.body.schema, data, false);
}

async function readMultipartBody(request, route) {
  requireContentType(request, 'multipart/form-data');
  checkDeclaredSize(request, route.maxBytes);
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, 'MALFORMED_FORM', 'Could not read the upload.');
  }
  const fields = {};
  for (const [name, value] of form.entries()) {
    const isFile = typeof value !== 'string';
    if (isFile && !route.body.files?.[name]) throw new HttpError(400, 'VALIDATION_FAILED', 'Unexpected file.', { details: [{ path: name, message: 'unexpected file' }] });
    if (!isFile) fields[name] = value;
  }
  const body = ensureValid(route.body.schema, fields, true);
  const files = {};
  for (const [name, spec] of Object.entries(route.body.files ?? {})) {
    if (form.get(name) || spec.required) files[name] = await readPhoto(form, name);
  }
  return { ...body, files };
}

/**
 * The API gateway. Every request passes the same pipeline before any handler runs:
 *   method allow-list → route match → per-IP throttle → path/query/body schema
 *   validation (closed objects, typed, size-capped) → seller session → object-level
 *   ownership → route rate limits → handler.
 */
export function createGateway({ routes, store, sessions, loaders, limits }) {
  const compiled = routes.map((route) => ({ ...route, match: compile(route.path) }));

  async function authenticate(request) {
    const header = request.headers.get('authorization') ?? '';
    const session = sessions.verify(header.replace(/^Bearer\s+/i, ''));
    if (!session) throw unauthorized();
    const shop = await loaders.shop(session.shop);
    if (!shop || shop.keyVersion !== session.keyVersion) throw unauthorized();
    return shop;
  }

  return async function handle(request) {
    try {
      if (!ALLOWED_METHODS.has(request.method)) {
        return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: [...ALLOWED_METHODS].join(', ') });
      }
      const url = new URL(request.url);
      // Vercel rewrites /api/x → /api?path=x; locally the path arrives unchanged.
      const path = `/${(url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/^\/+|\/+$/g, '')}`;
      url.searchParams.delete('path');

      const candidates = compiled.map((route) => ({ route, params: route.match(path) })).filter((c) => c.params);
      if (!candidates.length) throw notFound();
      const hit = candidates.find((c) => c.route.method === request.method);
      if (!hit) {
        const allow = candidates.map((c) => c.route.method).join(', ');
        return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: allow });
      }
      const { route } = hit;

      const ip = clientIp(request);
      await consume(store, [perMinute('api-ip', ip, limits.requestsPerIpMinute)], { message: () => 'Too many requests. Please slow down.' });

      const ctx = { request, url, ip, device: deviceId(request) };
      ctx.params = ensureValid(object(route.params ?? {}, Object.keys(route.params ?? {})), hit.params, true);
      ctx.query = ensureValid(object(route.query ?? {}, route.requiredQuery ?? []), Object.fromEntries(url.searchParams), true);
      if (route.body?.type === 'json') ctx.body = await readJsonBody(request, route);
      if (route.body?.type === 'multipart') ctx.body = await readMultipartBody(request, route);

      if (route.auth === 'seller') ctx.seller = await authenticate(request);
      if (route.owns) {
        // Object-level authorisation: the resource must belong to the caller's shop.
        // Missing and not-yours look identical, so ids can't be probed.
        const resource = await loaders[route.owns](ctx.params.id);
        if (!resource || resource.shopId !== ctx.seller.handle) throw notFound('This piece is no longer listed.');
        ctx.resource = resource;
      }
      if (route.rate) await consume(store, route.rate(ctx), { message: route.rateMessage });

      const result = await route.handler(ctx);
      if (result instanceof Response) return result;
      return json(result, typeof route.status === 'function' ? route.status(result) : route.status ?? 200);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
