/**
 * End-to-end smoke test against a deployed Jaribu (site + API).
 *   API_URL=https://… SITE_URL=https://… node scripts/smoke.mjs
 *
 * Read-only by default: it creates no shops and, in live mode, spends no credits.
 * Set SMOKE_TRYON=1 to also run one real try-on (costs one credit in live mode).
 * When the deployment uses access codes, SMOKE_ACCESS_CODE supplies one.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const API = (process.env.API_URL ?? '').replace(/\/+$/, '');
const SITE = (process.env.SITE_URL ?? '').replace(/\/+$/, '');
const SITE_ORIGIN = SITE ? new URL(SITE).origin : '';
if (!API || !SITE) throw new Error('Set API_URL and SITE_URL');

const DEVICE = `smoke_${Date.now().toString(36)}_device`;
let failures = 0;
let last = null; // the most recent API response, shown when a check fails

async function check(name, fn) {
  last = null;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures++;
    const said = last ? `\n      API said: HTTP ${last.status} ${last.text.replace(/\s+/g, ' ').slice(0, 300)}` : '';
    console.log(`  ✗ ${name}\n      ${error.message.split('\n')[0]}${said}`);
  }
}

async function call(path, { method = 'GET', headers = {}, json, body } = {}) {
  const res = await fetch(`${API}/api/${path}`, {
    method,
    headers: { origin: SITE_ORIGIN, 'x-device-id': DEVICE, ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(json) : body,
  });
  last = { status: res.status, text: await res.clone().text().catch(() => '') };
  return res;
}

const jsonOf = async (res) => ({ status: res.status, headers: res.headers, body: await res.json().catch(() => null) });

console.log(`\nSite  ${SITE}\nAPI   ${API}\n`);

// ------------------------------------------------------------------ site
console.log('Site');
await check('home page serves the app shell with a strict CSP', async () => {
  const res = await fetch(`${SITE}/`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  // Plain substring match: building a RegExp from the URL would need full escaping.
  assert.ok(html.includes(`connect-src &#39;self&#39; ${API}`), 'CSP allows the API origin');
});
for (const page of ['shop/', 'item/', 'studio/']) {
  await check(`${page} exists`, async () => assert.equal((await fetch(`${SITE}/${page}`)).status, 200));
}
const { seed } = await import('../seed/catalog.js');
await check('demo shop photos are served', async () => {
  const res = await fetch(`${SITE}/seed/${seed.items[0].photo}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /image\/jpeg/);
});

// ------------------------------------------------------------------ API: happy path
console.log('\nAPI');
let health;
await check('health is ok', async () => {
  health = await jsonOf(await call('health'));
  assert.equal(health.body?.ok, true);
});
const ACCESS = process.env.SMOKE_ACCESS_CODE ? { 'x-access-code': process.env.SMOKE_ACCESS_CODE } : {};
if (health.body?.access === 'code') {
  await check('generation without a code is refused', async () => {
    const res = await jsonOf(await call('tryons', { method: 'POST', body: new FormData() }));
    assert.equal(res.status, 403);
    assert.equal(res.body?.code, 'ACCESS_REQUIRED');
  });
}
console.log(`      mode: ${health.body?.mode}`);

await check('OpenAPI 3.1 contract is published', async () => {
  const { body } = await jsonOf(await call('openapi.json'));
  assert.equal(body.openapi, '3.1.0');
  assert.ok(Object.keys(body.paths).length >= 10);
});

let shop;
await check('demo shop lists pieces with absolute image URLs and no seller phone', async () => {
  const { status, body } = await jsonOf(await call('shops/kona-thrift'));
  assert.equal(status, 200);
  shop = body;
  assert.ok(body.items.length > 0);
  assert.equal(body.shop.whatsapp, undefined);
  assert.ok(body.items.every((i) => i.imageUrl.startsWith('https://')));
});

await check('a piece returns its real-size report', async () => {
  const { body } = await jsonOf(await call(`items/${shop.items[0].id}`));
  assert.ok(body.item.size?.note);
});

await check('reserving returns a WhatsApp link with a site link back to the piece', async () => {
  const piece = shop.items.find((i) => i.status === 'available');
  const { body } = await jsonOf(await call(`items/${piece.id}/reserve`, { method: 'POST', json: {} }));
  assert.match(body.whatsappUrl, /^https:\/\/wa\.me\/\d+\?text=/);
  assert.ok(decodeURIComponent(body.whatsappUrl).includes(`${SITE}/item/?id=${piece.id}`));
});

// ------------------------------------------------------------------ API: security
console.log('\nSecurity');
await check('CORS: allowed origin gets a preflight', async () => {
  const res = await call('tryons', { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST' } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE_ORIGIN);
});
await check('CORS: other origins are refused (preflight and real request)', async () => {
  const pre = await call('tryons', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
  assert.equal(pre.status, 403);
  const post = await call(`items/${shop.items[0].id}/reserve`, { method: 'POST', json: {}, headers: { origin: 'https://evil.example' } });
  assert.equal(post.status, 403);
});
await check('methods outside the allow-list get 405', async () => {
  for (const method of ['PUT', 'TRACE']) {
    const res = await call('health', { method }).catch(() => null);
    if (res) assert.equal(res.status, 405, method);
  }
});
await check('unknown fields are rejected (mass assignment)', async () => {
  const { status, body } = await jsonOf(await call('shops', { method: 'POST', json: { handle: 'x', name: 'x', whatsapp: '0', isAdmin: true } }));
  assert.equal(status, 400);
  assert.ok(body.details.some((d) => d.path === 'isAdmin'));
});
await check('injection-shaped ids are rejected by schema', async () => {
  assert.equal((await call(encodeURI("shops/x' OR 1=1"))).status, 400);
  assert.equal((await call(encodeURI('items/{"$ne":1}'))).status, 400);
});
await check('unknown query parameters are rejected', async () => assert.equal((await call('shops/kona-thrift?debug=1')).status, 400));
await check('oversized JSON gets 413', async () => {
  const res = await call('shops', { method: 'POST', json: { handle: 'big-one', name: 'x'.repeat(20_000), whatsapp: '0712345678' } });
  assert.equal(res.status, 413);
});
await check('studio needs a session; forged and alg:none tokens fail', async () => {
  assert.equal((await call('studio')).status, 401);
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":"kona-thrift","kv":1}').toString('base64url')}.`;
  assert.equal((await call('studio', { headers: { authorization: `Bearer ${none}` } })).status, 401);
});
await check('wrong seller key gets 401 (no hint whether the shop exists)', async () => {
  const { status, body } = await jsonOf(await call('sessions', { method: 'POST', json: { sellerKey: `jk_${'x'.repeat(32)}` } }));
  assert.equal(status, 401);
  assert.equal(body.code, 'UNAUTHORIZED');
});
await check('errors expose no stack traces or server internals', async () => {
  const res = await call('items/does-not-exist');
  const text = await res.text();
  assert.equal(res.status, 404);
  assert.doesNotMatch(text, /at \w+ \(|node_modules|\.js:\d+/);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

// ------------------------------------------------------------------ try-on
const canTry = health.body?.access !== 'code' || Boolean(process.env.SMOKE_ACCESS_CODE);
if (canTry && (health.body?.mode === 'demo' || process.env.SMOKE_TRYON === '1')) {
  console.log(`\nTry-on (${health.body?.mode} mode)`);
  await check('a try-on starts, polls with its token and finishes', async () => {
    const photo = await readFile(new URL('../public/seed/striped-shirt.jpg', import.meta.url));
    const form = new FormData();
    form.set('itemId', shop.items.find((i) => i.status === 'available').id);
    form.set('consent', 'true');
    form.set('adult', 'true');
    form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'photo.jpg');
    let result = (await jsonOf(await call('tryons', { method: 'POST', body: form, headers: ACCESS }))).body;
    assert.ok(result?.status, JSON.stringify(result));
    for (let i = 0; result.status === 'pending' && i < 45; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      result = { ...result, ...(await jsonOf(await call(`tryons/${result.id}?t=${encodeURIComponent(result.token)}`))).body };
    }
    assert.equal(result.status, 'success', JSON.stringify(result));
    console.log(`      result: ${String(result.resultUrl).slice(0, 60)}…`);
  });
} else {
  console.log('\nTry-on skipped in live mode (set SMOKE_TRYON=1 to spend one credit on it)');
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
