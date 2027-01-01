import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, it } from 'node:test';
import { createApp } from '../lib/app.js';
import { ClothsyError } from 'clothsy-ai';
import { createDemoClothsy } from '../lib/clothsy.js';
import { createMemoryStore } from '../lib/store/memory.js';
import { seed } from './fixtures/seed.js';
import { readPublicImage } from '../server/node.js';

const JPEG = new Uint8Array(await readFile(new URL('./fixtures/garment.jpg', import.meta.url)));
const LIMITS = {
  tryonsPerDeviceHour: 2,
  tryonsPerDeviceDay: 10,
  tryonsPerIpDay: 30,
  tryonsPerShopDay: 25,
  tryonsGlobalDay: 40,
  shopsPerIpDay: 3,
  itemsPerShopDay: 40,
  requestsPerIpMinute: 1000,
  loginsPerIpWindow: 3,
  creditReserve: 5,
  generationsPerCodeDay: 2,
  accessAttemptsPerIpHour: 4,
};
const DEVICE = 'device_aaaaaaaaaaaaaaaa';
const DEMO_KEY = `jk_${'d'.repeat(32)}`;

let app;
let clothsy;

const build = (overrides = {}) => {
  let t = 1_000_000;
  clothsy = overrides.clothsy ?? createDemoClothsy({ delayMs: 0, now: () => t++ });
  app = createApp({
    store: createMemoryStore(),
    clothsy,
    limits: { ...LIMITS, ...overrides.limits },
    seed,
    // The fixture's placeholder photos aren't shipped; every seeded path serves one test garment.
    readStatic: async (path) => (path.startsWith('/seed/') ? { bytes: JPEG, type: 'image/jpeg' } : readPublicImage(path)),
    demoSellerKey: DEMO_KEY,
    tokenSecret: 'test-secret',
    allowedOrigins: ['https://shop.example'],
    ...overrides.app,
  });
};

const call = (path, { method = 'GET', json, raw, form, headers = {} } = {}) => {
  const init = { method, headers: { 'x-device-id': DEVICE, ...headers } };
  if (json !== undefined) Object.assign(init, { body: JSON.stringify(json), headers: { 'content-type': 'application/json', ...init.headers } });
  if (raw !== undefined) init.body = raw;
  if (form) init.body = form;
  return app(new Request(`http://localhost/api/${path}`, init)).then(async (res) => ({
    status: res.status,
    headers: res.headers,
    body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer(),
  }));
};

const photoForm = (fields, bytes = JPEG) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  form.set('photo', new Blob([bytes], { type: 'image/jpeg' }), 'p.jpg');
  return form;
};

const bearer = (token) => ({ authorization: `Bearer ${token}` });

const openShop = async (handle = 'mama-thrift') => {
  const res = await call('shops', { method: 'POST', json: { handle, name: 'Mama Thrift', whatsapp: '0712345678' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body, auth: bearer(res.body.session.token) };
};

const listPiece = (auth, extra = {}) =>
  call('items', { method: 'POST', form: photoForm({ title: 'Linen shirt', category: 'top', audience: 'mens', priceKES: 800, pitToPit: 54, ...extra }), headers: auth });

const tryOn = (fields = {}, headers) => call('tryons', { method: 'POST', form: photoForm({ itemId: 'fadedtee01', consent: true, adult: true, ...fields }), headers });

beforeEach(() => build());

describe('catalog', () => {
  it('reports demo mode when no API key is configured', async () => {
    assert.deepEqual((await call('health')).body, { ok: true, mode: 'demo', access: 'open' });
  });

  it('serves the seeded demo shop without leaking the seller number', async () => {
    const { body } = await call('shops/kona-thrift');
    assert.equal(body.items.length, 8);
    assert.equal(body.shop.whatsapp, undefined);
    assert.match(body.items.find((i) => i.id === 'denimjkt90').size.note, /runs large/);
  });

  it('opens a shop, normalises the WhatsApp number and returns the key once with a session', async () => {
    const { sellerKey, session, auth } = await openShop();
    assert.match(sellerKey, /^jk_/);
    assert.match(session.token, /^eyJ/);
    assert.equal((await call('studio', { headers: auth })).body.shop.whatsapp, '254712345678');
  });

  it("doesn't expose platform internals to sellers (response filtering)", async () => {
    build({ clothsy: Object.assign(createDemoClothsy({ delayMs: 0 }), { demo: false, account: { credits: async () => 918273645 } }) });
    const { auth } = await openShop();
    const { body } = await call('studio', { headers: auth });
    assert.equal(body.credits, undefined);
    assert.doesNotMatch(JSON.stringify(body), /918273645|sellerKeyHash|keyVersion/);
  });

  it('keeps serving when topping up the demo shop fails', async () => {
    const broken = { ...seed, shop: { ...seed.shop, handle: 'broken-demo' }, items: [{ id: 'bad1', photo: 'x.jpg', title: 'No category' }] };
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      build({ app: { seed: broken } });
      assert.equal((await call('health')).status, 200);
      assert.equal((await call('openapi.json')).status, 200);
      assert.match(errors.join('\n'), /seeding failed/);
    } finally {
      console.error = original;
    }
  });

  it('removes a piece together with its stats', async () => {
    const { auth } = await openShop();
    const { id } = (await listPiece(auth)).body.item;
    await call(`items/${id}`);
    assert.equal((await call(`items/${id}`, { method: 'DELETE', headers: auth })).status, 200);
    assert.equal((await call(`items/${id}`)).status, 404);
  });

  it('rejects a taken handle', async () => {
    await openShop();
    assert.equal((await call('shops', { method: 'POST', json: { handle: 'mama-thrift', name: 'X Y', whatsapp: '0712345678' } })).status, 409);
  });

  it('lists a piece only with a real image and the measurement buyers need', async () => {
    const { auth } = await openShop();
    assert.equal((await listPiece(auth, { pitToPit: '' })).body.code, 'INVALID_FIELD');
    const fakeImage = new TextEncoder().encode('<svg onload=alert(1)>');
    const fake = await call('items', { method: 'POST', form: photoForm({ title: 'Linen shirt', category: 'top', audience: 'mens', priceKES: 800, pitToPit: 54 }, fakeImage), headers: auth });
    assert.equal(fake.body.code, 'UNSUPPORTED_IMAGE');
    const ok = await listPiece(auth);
    assert.equal(ok.status, 201);
    const image = await call(ok.body.item.imageUrl.replace('/api/', ''));
    assert.deepEqual(new Uint8Array(image.body).slice(0, 3), JPEG.slice(0, 3));
  });

  it('stores the garment passport and rejects values outside it', async () => {
    const { auth } = await openShop();
    const ok = await listPiece(auth, { material: '98% cotton, 2% elastane', stretch: 'some', adjustable: 'belt' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.item.stretch, 'some');
    assert.equal(ok.body.item.adjustable, 'belt');
    assert.equal(ok.body.item.material, '98% cotton, 2% elastane');
    assert.equal((await listPiece(auth, { stretch: 'infinite' })).status, 400);
    assert.equal((await listPiece(auth, { material: '<script>' })).status, 400);
    const plain = await listPiece(auth);
    assert.equal(plain.body.item.stretch, 'none');
  });

  it('reveals the seller WhatsApp only through a reservation link', async () => {
    const { body } = await call('items/fadedtee01/reserve', { method: 'POST', json: {} });
    assert.match(body.whatsappUrl, /^https:\/\/wa\.me\/254000000000\?text=/);
    assert.match(decodeURIComponent(body.whatsappUrl), /Faded graphic tee.*KES 450/);
  });

  it('blocks path traversal when reading shipped images', async () => {
    assert.equal(await readPublicImage('../package.json'), null);
    assert.equal(await readPublicImage('/../public-evil/x.jpg'), null, 'sibling folder with the same prefix');
    assert.ok(await readPublicImage('/seed/beige-waffle-sweater.jpg'));
  });
});

describe('gateway: schema validation', () => {
  it('rejects unknown fields instead of ignoring them (mass assignment)', async () => {
    const res = await call('shops', { method: 'POST', json: { handle: 'new-shop', name: 'New', whatsapp: '0712345678', keyVersion: 99, isAdmin: true } });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_FAILED');
    assert.deepEqual(res.body.details.map((d) => d.path).sort(), ['isAdmin', 'keyVersion']);
  });

  it('rejects wrong types and out-of-range values with field-level details', async () => {
    const { auth } = await openShop();
    const res = await call('items', { method: 'POST', form: photoForm({ title: 'Shirt', category: 'robe', audience: 'mens', priceKES: '12.5', pitToPit: 999 }), headers: auth });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details.map((d) => d.path).sort(), ['category', 'pitToPit', 'priceKES']);
  });

  it('rejects injection-shaped ids by pattern, before any handler runs', async () => {
    for (const path of ["shops/x' OR 1=1", 'shops/{"$ne":1}', 'items/<script>', 'items/a;rm -rf']) {
      assert.equal((await call(encodeURI(path))).status, 400, path);
    }
  });

  it('rejects unknown query parameters and malformed JSON', async () => {
    assert.equal((await call('shops/kona-thrift?debug=1')).status, 400);
    const res = await call('shops', { method: 'POST', raw: '{"handle":', headers: { 'content-type': 'application/json' } });
    assert.equal(res.body.code, 'MALFORMED_JSON');
  });

  it('enforces content type and payload size', async () => {
    assert.equal((await call('shops', { method: 'POST', raw: 'handle=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415);
    const big = { handle: 'big-shop', name: 'x'.repeat(20_000), whatsapp: '0712345678' };
    assert.equal((await call('shops', { method: 'POST', json: big })).status, 413);
  });

  it('rejects unexpected file fields in uploads', async () => {
    const form = photoForm({ itemId: 'fadedtee01', consent: true, adult: true });
    form.set('payload', new Blob(['#!/bin/sh']), 'x.sh');
    assert.equal((await call('tryons', { method: 'POST', form })).status, 400);
  });
});

describe('gateway: methods and throttling', () => {
  it('refuses methods outside the allow-list, with an Allow header', async () => {
    for (const method of ['PUT', 'OPTIONS', 'TRACE']) {
      // Request() refuses to construct TRACE, so pass a minimal request-shaped object.
      const res = await app({ method, url: 'http://localhost/api/shops/kona-thrift', headers: new Headers() });
      assert.equal(res.status, 405, method);
      assert.match(res.headers.get('allow'), /GET/);
    }
  });

  it('returns 405 with the methods a known path does support', async () => {
    const res = await call('studio', { method: 'DELETE' });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET');
  });

  it('matches route paths literally, so a dot is not a wildcard', async () => {
    assert.equal((await call('openapi.json')).status, 200);
    assert.equal((await call('openapiXjson')).status, 404);
  });

  it('throttles each IP across all endpoints', async () => {
    build({ limits: { requestsPerIpMinute: 3 } });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await call('health')).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
  });
});

describe('sessions and object-level authorisation', () => {
  it('does not accept the long-lived seller key as a session', async () => {
    const { sellerKey } = await openShop();
    assert.equal((await call('studio', { headers: bearer(sellerKey) })).status, 401);
  });

  it('exchanges a key for a session and guards against credential stuffing', async () => {
    const ok = await call('sessions', { method: 'POST', json: { sellerKey: DEMO_KEY } });
    assert.equal(ok.status, 201);
    assert.equal((await call('studio', { headers: bearer(ok.body.session.token) })).body.shop.handle, 'kona-thrift');
    const wrong = { sellerKey: `jk_${'x'.repeat(32)}` };
    assert.equal((await call('sessions', { method: 'POST', json: wrong })).status, 401);
    assert.equal((await call('sessions', { method: 'POST', json: wrong })).status, 401);
    assert.equal((await call('sessions', { method: 'POST', json: wrong })).status, 429);
  });

  it('rejects forged and tampered tokens', async () => {
    const { session } = await openShop();
    const [header, payload, sig] = session.token.split('.');
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.`;
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    const escalated = `${header}.${Buffer.from(JSON.stringify({ ...claims, sub: 'kona-thrift' })).toString('base64url')}.${sig}`;
    for (const token of [none, escalated, `${header}.${payload}.AAAA`, 'garbage']) {
      assert.equal((await call('studio', { headers: bearer(token) })).status, 401, token.slice(0, 20));
    }
  });

  it('revokes the old key and every outstanding session on rotation', async () => {
    const { sellerKey, auth } = await openShop();
    const rotated = await call('studio/key', { method: 'POST', headers: auth });
    assert.equal(rotated.status, 201);
    assert.equal((await call('studio', { headers: auth })).status, 401, 'old session');
    assert.equal((await call('sessions', { method: 'POST', json: { sellerKey } })).status, 401, 'old key');
    assert.equal((await call('studio', { headers: bearer(rotated.body.session.token) })).status, 200, 'new session');
  });

  it("never lets one seller change or delete another seller's piece (BOLA)", async () => {
    const a = await openShop('shop-a');
    const b = await openShop('shop-b');
    const { id } = (await listPiece(a.auth)).body.item;
    assert.equal((await call(`items/${id}`, { method: 'PATCH', json: { status: 'sold' }, headers: b.auth })).status, 404);
    assert.equal((await call(`items/${id}`, { method: 'DELETE', headers: b.auth })).status, 404);
    assert.equal((await call(`items/${id}`)).body.item.status, 'available');
    assert.equal((await call(`items/${id}`, { method: 'PATCH', json: { status: 'sold' }, headers: a.auth })).status, 200);
  });

  it('declares an ownership check on every seller route that takes an object id', () => {
    const unguarded = app.routes.filter((r) => r.auth === 'seller' && r.path.includes('{id}') && !r.owns);
    assert.deepEqual(unguarded.map((r) => r.id), []);
  });
});

describe('OpenAPI contract', () => {
  it('publishes a 3.1 document covering exactly the routes the gateway serves', async () => {
    const { body } = await call('openapi.json');
    assert.equal(body.openapi, '3.1.0');
    const operations = Object.values(body.paths).flatMap((p) => Object.values(p).map((o) => o.operationId));
    assert.deepEqual(operations.sort(), app.routes.map((r) => r.id).sort());
    assert.deepEqual(body.paths['/studio'].get.security, [{ sellerSession: [] }]);
    assert.equal(body.paths['/shops'].post.requestBody.content['application/json'].schema.additionalProperties, false);
    assert.equal(body.paths['/items'].post.requestBody.content['multipart/form-data'].schema.properties.photo.format, 'binary');
  });
});

describe('try-on', () => {
  it('requires consent, adulthood and a device id', async () => {
    assert.equal((await tryOn({ consent: false })).body.code, 'CONSENT_REQUIRED');
    assert.equal((await tryOn({ adult: false })).body.code, 'ADULT_REQUIRED');
    assert.equal((await tryOn({}, { 'x-device-id': 'bad' })).body.code, 'DEVICE_REQUIRED');
  });

  it('runs end to end with a signed, expiring capability token', async () => {
    const start = await tryOn();
    assert.equal(start.status, 202);
    assert.match(start.body.token, /^\d{10}\./);
    const forged = `${start.body.token.split('.')[0]}.${'A'.repeat(43)}`;
    assert.equal((await call(`tryons/${start.body.id}?t=${forged}`)).status, 404);
    const done = await call(`tryons/${start.body.id}?t=${start.body.token}`);
    assert.equal(done.body.status, 'success');
    assert.match(done.body.resultUrl, /^data:image\/jpeg;base64,/);
  });

  it('serves a repeat try-on from cache without spending a credit or a limit', async () => {
    const start = await tryOn();
    await call(`tryons/${start.body.id}?t=${start.body.token}`);
    for (let i = 0; i < 3; i++) {
      const again = await tryOn();
      assert.equal(again.status, 200);
      assert.equal(again.body.cached, true);
    }
    // A cached result still carries a live handle, so the shopper can complete the look from it.
    const cached = await tryOn();
    assert.equal(cached.body.id, start.body.id);
    assert.equal((await call(`tryons/${cached.body.id}/layers`, { method: 'POST', json: { t: cached.body.token, itemId: 'blktrouser' } })).status, 202);
  });

  it('enforces the per-device limit and refunds it when a try-on fails', async () => {
    const other = (n) => {
      const bytes = JPEG.slice();
      bytes[bytes.length - 3] = n; // different photo → no cache hit
      return call('tryons', { method: 'POST', form: photoForm({ itemId: 'fadedtee01', consent: true, adult: true }, bytes) });
    };
    const create = clothsy.tryons.create;
    clothsy.tryons.create = async () => {
      throw Object.assign(new Error('rejected'), { status: 422, code: 'PERSON_PHOTO_REJECTED' });
    };
    const rejected = await other(1);
    assert.equal(rejected.status, 422);
    assert.match(rejected.body.tip, /full-length photo/);
    clothsy.tryons.create = create;

    assert.equal((await other(2)).status, 202);
    assert.equal((await other(3)).status, 202);
    assert.equal((await other(4)).body.code, 'LIMIT_REACHED');
  });

  it('pauses public try-ons when account credits fall to the reserve', async () => {
    build({ clothsy: Object.assign(createDemoClothsy({ delayMs: 0 }), { demo: false, account: { credits: async () => 5 } }) });
    const res = await tryOn();
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'TRYON_PAUSED');
  });

  it('refuses sold pieces', async () => {
    const { body } = await call('sessions', { method: 'POST', json: { sellerKey: DEMO_KEY } });
    assert.equal((await call('items/fadedtee01', { method: 'PATCH', json: { status: 'sold' }, headers: bearer(body.session.token) })).status, 200);
    assert.equal((await tryOn()).status, 410);
  });
});

const poll = async (start) => (await call(`tryons/${start.body.id}?t=${start.body.token}`)).body;
const sellerSession = async (key = DEMO_KEY) => bearer((await call('sessions', { method: 'POST', json: { sellerKey: key } })).body.session.token);

describe('access codes', () => {
  const CODE = 'judge-code-0123456789';
  const withCodes = () => build({ app: { accessCodes: `judges:${CODE}` } });

  it('leaves generation open when no codes are configured', async () => {
    assert.equal((await tryOn()).status, 202);
    assert.equal((await call('health')).body.access, 'open');
  });

  it('asks for a code, refuses a wrong one and accepts the right one', async () => {
    withCodes();
    assert.equal((await call('health')).body.access, 'code');
    assert.equal((await tryOn()).body.code, 'ACCESS_REQUIRED');
    assert.equal((await tryOn({}, { 'x-access-code': 'not-the-right-code' })).body.code, 'ACCESS_DENIED');
    assert.equal((await tryOn({}, { 'x-access-code': CODE })).status, 202);
  });

  it('caps each code per day', async () => {
    withCodes();
    const other = { itemId: 'denimjkt90' };
    assert.equal((await tryOn({}, { 'x-access-code': CODE })).status, 202);
    assert.equal((await tryOn(other, { 'x-access-code': CODE })).status, 202);
    assert.equal((await tryOn({ itemId: 'creamknit1' }, { 'x-access-code': CODE })).status, 429);
  });

  it('lets invited testers past the per-device caps, still within the code cap', async () => {
    build({ app: { accessCodes: `judges:${CODE}` }, limits: { generationsPerCodeDay: 10 } });
    for (const itemId of ['fadedtee01', 'denimjkt90', 'creamknit1']) {
      const res = await tryOn({ itemId }, { 'x-access-code': CODE });
      assert.equal(res.status, 202, JSON.stringify(res.body));
    }
  });

  it('keeps the per-device caps for the public when no codes are set', async () => {
    const statuses = [];
    for (const itemId of ['fadedtee01', 'denimjkt90', 'creamknit1']) statuses.push((await tryOn({ itemId })).status);
    assert.deepEqual(statuses, [202, 202, 429]);
  });

  it('tells the buyer when Clothsy refuses the piece itself', async () => {
    const base = createDemoClothsy({ delayMs: 0 });
    const refusing = { ...base, tryons: { ...base.tryons, create: async () => { throw new ClothsyError('garment not supported', { code: 'GARMENT_NOT_SUPPORTED', status: 422 }); } } };
    build({ clothsy: refusing });
    const res = await tryOn();
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.code, 'PIECE_REFUSED');
    assert.match(res.body.error ?? res.body.message, /can't be tried on/);
  });

  it('throttles guessing per IP', async () => {
    withCodes();
    for (let i = 0; i < 4; i++) assert.equal((await tryOn({}, { 'x-access-code': `guess-${i}-xxxxxxxxxx` })).status, 403);
    assert.equal((await tryOn({}, { 'x-access-code': CODE })).status, 429);
  });

  it('gates model shots as well, and documents the header', async () => {
    withCodes();
    const spec = (await call('openapi.json')).body;
    assert.deepEqual(spec.paths['/tryons'].post.security, [{ accessCode: [] }]);
    assert.deepEqual(spec.paths['/items/{id}/model-shot'].post.security, [{ sellerSession: [], accessCode: [] }]);
    assert.deepEqual(spec.paths['/shops/{handle}'].get.security, []);
  });

  it('rejects malformed configuration at start-up', () => {
    assert.throws(() => build({ app: { accessCodes: 'judges:short' } }), /at least 12/);
    assert.throws(() => build({ app: { accessCodes: 'Bad Label:judge-code-0123456789' } }), /label/);
  });
});

describe('CORS and client identity', () => {
  it('answers preflight only for allowed origins', async () => {
    const ok = await call('shops', { method: 'OPTIONS', headers: { origin: 'https://shop.example', 'access-control-request-method': 'POST' } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://shop.example');
    assert.match(ok.headers.get('access-control-allow-headers'), /authorization/);
    const evil = await call('shops', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
  });

  it('refuses requests from other sites outright, which also stops cross-site request forgery', async () => {
    const res = await call('items/fadedtee01/reserve', { method: 'POST', json: {}, headers: { origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ORIGIN_NOT_ALLOWED');
  });

  it('serves allowed and same-origin callers, echoing only the allowed origin', async () => {
    const cross = await call('shops/kona-thrift', { headers: { origin: 'https://shop.example' } });
    assert.equal(cross.headers.get('access-control-allow-origin'), 'https://shop.example');
    const same = await call('shops/kona-thrift', { headers: { origin: 'http://localhost' } });
    assert.equal(same.status, 200);
    assert.equal(same.headers.get('access-control-allow-origin'), null);
  });

  it("can't be dodged by spoofing X-Forwarded-For when the platform IP header is used", async () => {
    build({ limits: { requestsPerIpMinute: 2 }, app: { ipHeader: 'cf-connecting-ip' } });
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await call('health', { headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': `10.0.0.${i}` } })).status);
    }
    assert.deepEqual(statuses, [200, 200, 429]);
  });

  it('builds absolute image links for a site and API on different hosts', async () => {
    build({ app: { siteUrl: 'https://site.example/jaribu', apiUrl: 'https://api.example' } });
    const { body } = await call('shops/kona-thrift');
    assert.equal(body.items.find((i) => i.id === 'fadedtee01').imageUrl, 'https://site.example/jaribu/seed/faded-tee.jpg');
    const { auth } = await openShop();
    assert.match((await listPiece(auth)).body.item.imageUrl, /^https:\/\/api\.example\/api\/images\/[A-Za-z0-9]{14}$/);
  });
});

describe('complete the look', () => {
  it('layers a second piece from the same shop onto a finished try-on', async () => {
    const first = await tryOn();
    assert.equal((await poll(first)).status, 'success');
    const layered = await call(`tryons/${first.body.id}/layers`, { method: 'POST', json: { t: first.body.token, itemId: 'blktrouser' } });
    assert.equal(layered.status, 202);
    const done = await poll(layered);
    assert.equal(done.status, 'success');
    assert.deepEqual(done.items, ['fadedtee01', 'blktrouser']);
  });

  it("can't build on someone else's try-on, an unfinished one, or the same piece twice", async () => {
    const first = await tryOn();
    const forged = `${first.body.token.split('.')[0]}.${'A'.repeat(43)}`;
    assert.equal((await call(`tryons/${first.body.id}/layers`, { method: 'POST', json: { t: forged, itemId: 'blktrouser' } })).status, 404);
    assert.equal((await call(`tryons/${first.body.id}/layers`, { method: 'POST', json: { t: first.body.token, itemId: 'blktrouser' } })).status, 404, 'not finished yet');
    await poll(first);
    const again = await call(`tryons/${first.body.id}/layers`, { method: 'POST', json: { t: first.body.token, itemId: 'fadedtee01' } });
    assert.equal(again.body.code, 'ALREADY_IN_LOOK');
  });

  it('keeps a look to one shop', async () => {
    const { auth } = await openShop();
    const other = (await listPiece(auth)).body.item.id;
    const first = await tryOn();
    await poll(first);
    const res = await call(`tryons/${first.body.id}/layers`, { method: 'POST', json: { t: first.body.token, itemId: other } });
    assert.equal(res.body.code, 'DIFFERENT_SHOP');
  });

  it('reserves a whole look in one WhatsApp message with the total', async () => {
    const { body } = await call('items/fadedtee01/reserve', { method: 'POST', json: { with: ['blktrouser'] } });
    const text = decodeURIComponent(body.whatsappUrl);
    assert.match(text, /reserve this look \(KES 1,400 total\)/);
    assert.match(text, /Faded graphic tee[\s\S]*Black high-waist trousers/);
    assert.equal((await call('items/fadedtee01/reserve', { method: 'POST', json: { with: ['a', 'b', 'c'] } })).status, 400, 'look size capped');
  });
});

describe('model shots', () => {
  it("turns a seller's flat-lay into a saved on-model photo", async () => {
    const auth = await sellerSession();
    assert.equal((await call('items/floralwrap/model-shot', { method: 'POST', headers: auth })).body.code, 'MODEL_PHOTO_REQUIRED');

    const form = photoForm({ consent: true, adult: true });
    const model = await call('studio/model', { method: 'POST', form, headers: auth });
    assert.equal(model.status, 201);
    assert.equal((await call('studio', { headers: auth })).body.modelPhoto.ready, true);

    const shot = await call('items/floralwrap/model-shot', { method: 'POST', headers: auth });
    assert.equal(shot.status, 202);
    const done = await poll(shot);
    assert.equal(done.saved, true);
    const { item } = (await call('items/floralwrap')).body;
    assert.match(item.modelImageUrl, /^\/api\/images\/[A-Za-z0-9]{14}$/);
    const image = await call(item.modelImageUrl.replace('/api/', ''));
    assert.deepEqual(new Uint8Array(image.body).slice(0, 3), new Uint8Array([0xff, 0xd8, 0xff]));
  });

  it('saves a model shot whose result URL redirects to a storage CDN', async () => {
    const jpeg = JPEG;
    const live = Object.assign(createDemoClothsy({ delayMs: 0 }), { demo: false });
    const retrieve = live.tryons.retrieve;
    live.tryons.retrieve = async (id) => ({ ...(await retrieve(id)), resultUrl: 'https://results.example/r/1' });
    const fetchImpl = async () => Object.assign(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }), {});
    const redirected = async (url, init) => {
      assert.equal(init.redirect, 'follow');
      const res = await fetchImpl(url, init);
      Object.defineProperty(res, 'url', { value: 'https://cdn.results.example/r/1.jpg' });
      return res;
    };
    build({ clothsy: live, app: { fetchImpl: redirected } });
    const auth = await sellerSession();
    await call('studio/model', { method: 'POST', form: photoForm({ consent: true, adult: true }), headers: auth });
    const done = await poll(await call('items/floralwrap/model-shot', { method: 'POST', headers: auth }));
    assert.equal(done.saved, true);
  });

  it("refuses model shots on another seller's piece and without consent", async () => {
    const { auth } = await openShop();
    assert.equal((await call('items/floralwrap/model-shot', { method: 'POST', headers: auth })).status, 404);
    const res = await call('studio/model', { method: 'POST', form: photoForm({ consent: false, adult: true }), headers: auth });
    assert.equal(res.body.code, 'CONSENT_REQUIRED');
  });
});
