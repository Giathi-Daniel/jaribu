import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, it } from 'node:test';
import { createApp, readPublicImage } from '../lib/app.js';
import { createDemoClothsy } from '../lib/clothsy.js';
import { createMemoryStore } from '../lib/store/memory.js';

const seed = JSON.parse(await readFile(new URL('../seed/catalog.json', import.meta.url), 'utf8'));
const JPEG = new Uint8Array(await readFile(new URL('../public/seed/faded-tee.jpg', import.meta.url)));
const LIMITS = {
  tryonsPerDeviceHour: 2,
  tryonsPerDeviceDay: 10,
  tryonsPerIpDay: 30,
  tryonsPerShopDay: 25,
  tryonsGlobalDay: 40,
  shopsPerIpDay: 2,
  itemsPerShopDay: 40,
};
const DEVICE = 'device_aaaaaaaaaaaaaaaa';
const BASE = 'http://localhost/api/';

let app;
let clothsy;

const call = (path, { method = 'GET', json, form, headers = {} } = {}) => {
  const init = { method, headers: { 'x-device-id': DEVICE, ...headers } };
  if (json) Object.assign(init, { body: JSON.stringify(json), headers: { ...init.headers, 'content-type': 'application/json' } });
  if (form) init.body = form;
  return app(new Request(BASE + path, init)).then(async (res) => ({ status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer() }));
};

const photoForm = (fields, bytes = JPEG, name = 'p.jpg') => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  form.set('photo', new Blob([bytes], { type: 'image/jpeg' }), name);
  return form;
};

const newShop = async (handle = 'mama-thrift') => {
  const res = await call('shops', { method: 'POST', json: { handle, name: 'Mama Thrift', whatsapp: '0712345678' } });
  return { ...res.body, auth: { authorization: `Bearer ${res.body.sellerKey}` } };
};

const tryOn = (fields = {}, headers) =>
  call('tryons', { method: 'POST', form: photoForm({ itemId: 'fadedtee01', consent: true, adult: true, ...fields }), headers });

beforeEach(() => {
  let t = 1_000_000;
  clothsy = createDemoClothsy({ delayMs: 0, now: () => t++ });
  app = createApp({ store: createMemoryStore(), clothsy, limits: LIMITS, seed });
});

describe('catalog', () => {
  it('reports demo mode when no API key is configured', async () => {
    assert.deepEqual((await call('health')).body, { ok: true, mode: 'demo' });
  });

  it('serves the seeded demo shop with a size report per piece', async () => {
    const { status, body } = await call('shops/kona-thrift');
    assert.equal(status, 200);
    assert.equal(body.items.length, 8);
    assert.equal(body.shop.whatsapp, undefined, 'seller number must not leak in public listings');
    const jacket = body.items.find((i) => i.id === 'denimjkt90');
    assert.match(jacket.size.note, /runs large/);
  });

  it('creates a shop, normalises the WhatsApp number and returns the seller key once', async () => {
    const { shop, sellerKey } = await newShop();
    assert.match(sellerKey, /^jk_/);
    assert.equal(shop.handle, 'mama-thrift');
    const studio = await call('studio', { headers: { authorization: `Bearer ${sellerKey}` } });
    assert.equal(studio.body.shop.whatsapp, '254712345678');
  });

  it('rejects a taken handle and bad input', async () => {
    await newShop();
    assert.equal((await call('shops', { method: 'POST', json: { handle: 'mama-thrift', name: 'X Y', whatsapp: '0712345678' } })).status, 409);
    assert.equal((await call('shops', { method: 'POST', json: { handle: 'ab', name: 'X Y', whatsapp: '0712345678' } })).status, 400);
    assert.equal((await call('shops', { method: 'POST', json: { handle: 'good-one', name: 'X Y', whatsapp: '123' } })).status, 400);
  });

  it('limits new shops per network', async () => {
    await newShop('one-shop');
    await newShop('two-shop');
    assert.equal((await call('shops', { method: 'POST', json: { handle: 'three-shop', name: 'X Y', whatsapp: '0712345678' } })).status, 429);
  });

  it('requires a valid seller key for the studio', async () => {
    assert.equal((await call('studio')).status, 401);
    assert.equal((await call('studio', { headers: { authorization: 'Bearer jk_wrongwrongwrongwrongwrongwrongwr' } })).status, 401);
  });

  it('lists a piece only with a real image and the measurement buyers need', async () => {
    const { auth } = await newShop();
    const fields = { title: 'Linen shirt', category: 'top', audience: 'mens', priceKES: 800, labelSystem: 'UK', labelSize: '40' };
    assert.equal((await call('items', { method: 'POST', form: photoForm(fields), headers: auth })).body.code, 'INVALID_FIELD');
    const fake = await call('items', { method: 'POST', form: photoForm({ ...fields, pitToPit: 54 }, new TextEncoder().encode('<svg onload=alert(1)>')), headers: auth });
    assert.equal(fake.body.code, 'UNSUPPORTED_IMAGE');
    const ok = await call('items', { method: 'POST', form: photoForm({ ...fields, pitToPit: 54 }), headers: auth });
    assert.equal(ok.status, 201);
    const image = await call(ok.body.item.imageUrl.replace('/api/', ''));
    assert.equal(image.status, 200);
    assert.deepEqual(new Uint8Array(image.body).slice(0, 3), JPEG.slice(0, 3));
  });

  it("does not let one seller change another seller's piece", async () => {
    const { auth } = await newShop();
    const res = await call('items/fadedtee01', { method: 'PATCH', json: { status: 'sold' }, headers: auth });
    assert.equal(res.status, 404);
  });

  it('reveals the seller WhatsApp only through a reservation link', async () => {
    const { body } = await call('items/fadedtee01/reserve', { method: 'POST' });
    assert.match(body.whatsappUrl, /^https:\/\/wa\.me\/254000000000\?text=/);
    assert.match(decodeURIComponent(body.whatsappUrl), /Faded graphic tee.*KES 450/);
  });

  it('blocks path traversal when reading shipped images', async () => {
    assert.equal(await readPublicImage('../package.json'), null);
    assert.ok(await readPublicImage('/seed/faded-tee.jpg'));
  });
});

describe('try-on', () => {
  it('requires consent, adulthood and a device id', async () => {
    assert.equal((await tryOn({ consent: false })).body.code, 'CONSENT_REQUIRED');
    assert.equal((await tryOn({ adult: false })).body.code, 'ADULT_REQUIRED');
    assert.equal((await tryOn({}, { 'x-device-id': 'bad' })).body.code, 'DEVICE_REQUIRED');
  });

  it('runs end to end: start, poll with a signed token, then success', async () => {
    const start = await tryOn();
    assert.equal(start.status, 202);
    assert.equal(start.body.demo, true);
    assert.equal((await call(`tryons/${start.body.id}?t=forged`)).status, 404);
    const done = await call(`tryons/${start.body.id}?t=${start.body.token}`);
    assert.equal(done.body.status, 'success');
    assert.match(done.body.resultUrl, /^data:image\/jpeg;base64,/);
  });

  it('serves a repeat try-on from cache without spending a credit or a limit', async () => {
    const start = await tryOn();
    await call(`tryons/${start.body.id}?t=${start.body.token}`);
    for (let i = 0; i < 3; i++) {
      const again = await tryOn();
      assert.equal(again.body.cached, true);
    }
  });

  it('enforces the per-device limit and refunds it when a try-on fails', async () => {
    const other = (n) => {
      const bytes = JPEG.slice();
      bytes[bytes.length - 3] = n; // different photo → no cache hit
      return call('tryons', { method: 'POST', form: photoForm({ itemId: 'fadedtee01', consent: true, adult: true }, bytes) });
    };
    const failing = clothsy.tryons.create;
    clothsy.tryons.create = async () => {
      throw Object.assign(new Error('rejected'), { status: 422, code: 'PERSON_PHOTO_REJECTED' });
    };
    const rejected = await other(1);
    assert.equal(rejected.status, 422);
    assert.match(rejected.body.tip, /full-length photo/);
    clothsy.tryons.create = failing;

    assert.equal((await other(2)).status, 202);
    assert.equal((await other(3)).status, 202);
    const blocked = await other(4);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'LIMIT_REACHED');
  });

  it('refuses sold pieces', async () => {
    await call('items/fadedtee01');
    const store = createMemoryStore();
    app = createApp({ store, clothsy, limits: LIMITS, seed, demoSellerKey: 'jk_demodemodemodemodemodemodemodemo' });
    const auth = { authorization: 'Bearer jk_demodemodemodemodemodemodemodemo' };
    assert.equal((await call('items/fadedtee01', { method: 'PATCH', json: { status: 'sold' }, headers: auth })).status, 200);
    assert.equal((await tryOn()).status, 410);
  });
});
