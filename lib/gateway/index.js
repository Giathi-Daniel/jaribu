import { Buffer } from 'node:buffer';
import { HttpError, clientIp, deviceId, errorResponse, json, notFound, readPhoto, unauthorized } from '../http.js';
import { consume, daily, hourly, perMinute } from '../limits.js';
import { object, validate } from './schema.js';

/** Everything else (TRACE, PUT, OPTIONS, CONNECT, …) is refused before routing. No CORS: the API is same-origin only. */
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'DELETE']);
const DEFAULT_JSON_BYTES = 16 * 1024;

const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

/** "/items/{id}/reserve" → matcher returning { id } or null. Literal parts are escaped. */
function compile(template) {
  const names = [];
  const source = template
    .split(/(\{\w+\})/)
    .map((part) => (/^\{\w+\}$/.test(part) ? (names.push(part.slice(1, -1)), '([^/]+)') : escapeRegExp(part)))
    .join('');
  const re = new RegExp(`^${source}$`);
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
 *   origin allow-list (CORS) → method allow-list → route match → per-IP throttle → access code (AI routes) →
 *   path/query/body schema validation (closed objects, typed, size-capped) →
 *   seller session → object-level ownership → route rate limits → handler.
 *
 * @param {{allowedOrigins?: string[], ipHeader?: string}} options
 *   allowedOrigins: browser origins allowed to call cross-origin (the GitHub Pages site).
 *   ipHeader: the one header the platform guarantees carries the caller's IP.
 */
export function createGateway({ routes, store, sessions, loaders, limits, access = { enabled: false }, allowedOrigins = [], ipHeader = 'x-forwarded-for' }) {
  const compiled = routes.map((route) => ({ ...route, match: compile(route.path) }));
  const origins = new Set(allowedOrigins.map((o) => o.toLowerCase()));

  async function authenticate(request) {
    const header = request.headers.get('authorization') ?? '';
    const session = sessions.verify(header.replace(/^Bearer\s+/i, ''));
    if (!session) throw unauthorized();
    const shop = await loaders.shop(session.shop);
    if (!shop || shop.keyVersion !== session.keyVersion) throw unauthorized();
    return shop;
  }

  /**
   * Routes that spend AI credits need an access code once codes are configured.
   * Attempts are throttled per IP so codes can't be guessed; each code has a daily cap.
   */
  async function checkAccess(request, ip) {
    const code = request.headers.get('x-access-code') ?? '';
    if (!code) throw new HttpError(403, 'ACCESS_REQUIRED', 'Live try-on is open to invited testers. Enter your access code.');
    await consume(store, [hourly('access-attempt', ip, limits.accessAttemptsPerIpHour)], { message: () => 'Too many attempts. Please try again later.' });
    const label = access.check(code);
    if (!label) throw new HttpError(403, 'ACCESS_DENIED', 'That access code is not valid.');
    await consume(store, [daily('access-code', label, limits.generationsPerCodeDay)], { message: () => 'This access code has used today\'s try-ons. Please try again tomorrow.' });
    return label;
  }

  /** CORS headers for an allowed cross-origin caller; none for same-origin requests. */
  function corsHeaders(origin) {
    if (!origin || !origins.has(origin)) return {};
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }

  function preflight(request, origin) {
    if (!origins.has(origin)) return json({ error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' }, 403);
    const method = request.headers.get('access-control-request-method') ?? '';
    if (!ALLOWED_METHODS.has(method)) return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: [...ALLOWED_METHODS].join(', ') });
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders(origin),
        'Access-Control-Allow-Methods': [...ALLOWED_METHODS].join(', '),
        'Access-Control-Allow-Headers': 'authorization, content-type, x-device-id, x-access-code',
        'Access-Control-Max-Age': '600',
      },
    });
  }

  async function route(request, url, origin) {
    // Browsers always send Origin on cross-site POST/PATCH/DELETE and on fetches; refusing
    // unknown sites outright (not just withholding CORS headers) also blocks blind CSRF.
    if (origin && origin !== url.origin && !origins.has(origin)) {
      return json({ error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' }, 403);
    }
    if (!ALLOWED_METHODS.has(request.method)) {
      return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: [...ALLOWED_METHODS].join(', ') });
    }
    const path = `/${url.pathname.replace(/^\/api\/?/, '').replace(/^\/+|\/+$/g, '')}`;

    const candidates = compiled.map((r) => ({ route: r, params: r.match(path) })).filter((c) => c.params);
    if (!candidates.length) throw notFound();
    const hit = candidates.find((c) => c.route.method === request.method);
    if (!hit) {
      const allow = candidates.map((c) => c.route.method).join(', ');
      return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: allow });
    }
    const spec = hit.route;

    const ip = clientIp(request, ipHeader);
    await consume(store, [perMinute('api-ip', ip, limits.requestsPerIpMinute)], { message: () => 'Too many requests. Please slow down.' });

    const ctx = { request, url, ip, device: deviceId(request) };
    // Checked before the body is read, so an upload without a valid code is never parsed.
    if (spec.access && access.enabled) ctx.access = await checkAccess(request, ctx.ip);
    ctx.params = ensureValid(object(spec.params ?? {}, Object.keys(spec.params ?? {})), hit.params, true);
    ctx.query = ensureValid(object(spec.query ?? {}, spec.requiredQuery ?? []), Object.fromEntries(url.searchParams), true);
    if (spec.body?.type === 'json') ctx.body = await readJsonBody(request, spec);
    if (spec.body?.type === 'multipart') ctx.body = await readMultipartBody(request, spec);

    if (spec.auth === 'seller') ctx.seller = await authenticate(request);
    if (spec.owns) {
      // Object-level authorisation: the resource must belong to the caller's shop.
      // Missing and not-yours look identical, so ids can't be probed.
      const resource = await loaders[spec.owns](ctx.params.id);
      if (!resource || resource.shopId !== ctx.seller.handle) throw notFound('This piece is no longer listed.');
      ctx.resource = resource;
    }
    if (spec.rate) await consume(store, spec.rate(ctx), { message: spec.rateMessage });

    const result = await spec.handler(ctx);
    if (result instanceof Response) return result;
    return json(result, typeof spec.status === 'function' ? spec.status(result) : spec.status ?? 200);
  }

  return async function handle(request) {
    const origin = request.headers.get('origin')?.toLowerCase() ?? null;
    let response;
    try {
      const url = new URL(request.url);
      response = request.method === 'OPTIONS' && origin ? preflight(request, origin) : await route(request, url, origin);
    } catch (error) {
      response = errorResponse(error);
    }
    for (const [key, value] of Object.entries(corsHeaders(origin))) response.headers.set(key, value);
    return response;
  };
}
