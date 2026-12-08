import { readFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCatalog } from './catalog.js';
import { getClothsy } from './clothsy.js';
import { config } from './config.js';
import { badRequest, clientIp, deviceId, errorResponse, json, notFound, readForm, readJsonBody, readPhoto } from './http.js';
import { daily, usage } from './limits.js';
import { sniffImage } from './security.js';
import { getStore } from './store/index.js';
import { createTryOnService } from './tryon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');

/** Reads a shipped static image (demo shop photos) without allowing path traversal. */
export async function readPublicImage(path) {
  const full = normalize(join(PUBLIC_DIR, path));
  if (!full.startsWith(PUBLIC_DIR)) return null;
  const bytes = new Uint8Array(await readFile(full).catch(() => new Uint8Array()));
  const type = sniffImage(bytes);
  return type ? { bytes, type } : null;
}

const formFields = (form) => Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string'));

/**
 * Builds the request handler. Every dependency is injected, so tests run the real
 * routes against an in-memory store and the demo try-on client.
 */
export function createApp({ store, clothsy, limits, seed, demoSellerKey, readStatic = readPublicImage, origin = null }) {
  const catalog = createCatalog({ store });
  const tryons = createTryOnService({
    store,
    clothsy,
    catalog,
    limits,
    readStatic,
    origin,
    cacheSeconds: config.resultCacheSeconds,
    imageIdSeconds: config.imageIdCacheSeconds,
  });
  let seeded = null;
  const ensureSeed = () => (seeded ??= seed ? catalog.ensureSeed(seed, demoSellerKey) : Promise.resolve());

  const withStats = async (item) => ({ ...catalog.publicItem(item), stats: await catalog.stats(item.id) });

  const routes = [
    ['GET', /^health$/, async () => json({ ok: true, mode: clothsy.demo ? 'demo' : 'live' })],

    ['POST', /^shops$/, async (req) => {
      const { shop, sellerKey } = await catalog.createShop(await readJsonBody(req), clientIp(req), limits.shopsPerIpDay);
      return json({ shop: catalog.publicShop(shop), sellerKey }, 201);
    }],

    ['GET', /^shops\/([a-z0-9-]{3,30})$/, async (req, [handle]) => {
      const shop = await catalog.getShop(handle);
      if (!shop) throw notFound('Shop not found.');
      const items = (await catalog.listItems(handle)).map(catalog.publicItem);
      return json({ shop: catalog.publicShop(shop), items });
    }],

    ['GET', /^studio$/, async (req) => {
      const shop = await catalog.authSeller(req);
      const items = await Promise.all((await catalog.listItems(shop.handle)).map(withStats));
      const used = await usage(store, daily('tryon-shop', shop.handle, limits.tryonsPerShopDay));
      return json({
        shop: { ...catalog.publicShop(shop), whatsapp: shop.whatsapp },
        items,
        tryons: { usedToday: used, dailyAllowance: limits.tryonsPerShopDay },
        mode: clothsy.demo ? 'demo' : 'live',
      });
    }],

    ['POST', /^items$/, async (req) => {
      const shop = await catalog.authSeller(req);
      const form = await readForm(req);
      const item = await catalog.createItem(shop, formFields(form), await readPhoto(form), limits.itemsPerShopDay);
      return json({ item: catalog.publicItem(item) }, 201);
    }],

    ['GET', /^items\/([A-Za-z0-9_-]{4,40})$/, async (req, [id]) => {
      const item = await catalog.requireItem(id);
      const shop = await catalog.getShop(item.shopId);
      await catalog.bump(id, 'views');
      return json({ item: catalog.publicItem(item), shop: catalog.publicShop(shop) });
    }],

    ['PATCH', /^items\/([A-Za-z0-9_-]{4,40})$/, async (req, [id]) => {
      const shop = await catalog.authSeller(req);
      const { status } = await readJsonBody(req);
      return json({ item: catalog.publicItem(await catalog.setStatus(shop, id, status)) });
    }],

    ['DELETE', /^items\/([A-Za-z0-9_-]{4,40})$/, async (req, [id]) => {
      await catalog.removeItem(await catalog.authSeller(req), id);
      return json({ ok: true });
    }],

    // The seller's number is only revealed here, at the moment a buyer chooses to message them.
    ['POST', /^items\/([A-Za-z0-9_-]{4,40})\/reserve$/, async (req, [id], url) => {
      const item = await catalog.requireItem(id);
      if (item.status !== 'available') throw badRequest('This piece is already reserved or sold.', 'NOT_AVAILABLE');
      const shop = await catalog.getShop(item.shopId);
      await catalog.bump(id, 'reserves');
      const link = `${origin ?? url.origin}/i/${id}`;
      const text = `Hi ${shop.name}! I'd like to reserve "${item.title}" (KES ${item.priceKES.toLocaleString('en-KE')}). ${link}\nI checked the fit on Jaribu.`;
      return json({ whatsappUrl: `https://wa.me/${shop.whatsapp}?text=${encodeURIComponent(text)}` });
    }],

    ['GET', /^images\/([A-Za-z0-9]{14})$/, async (req, [id]) => {
      const image = await catalog.getImage(id);
      if (!image) throw notFound('Image not found.');
      return new Response(image.bytes, {
        headers: { 'Content-Type': image.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
      });
    }],

    ['POST', /^tryons$/, async (req, _, url) => {
      const form = await readForm(req);
      const item = await catalog.requireItem(String(form.get('itemId') ?? ''));
      const result = await tryons.start({
        item,
        photo: await readPhoto(form),
        consent: form.get('consent') === 'true',
        adult: form.get('adult') === 'true',
        device: deviceId(req),
        ip: clientIp(req),
        requestOrigin: url.origin,
      });
      return json(result, result.status === 'pending' ? 202 : 200);
    }],

    ['GET', /^tryons\/([A-Za-z0-9_-]{4,80})$/, async (req, [id], url) => json(await tryons.poll(id, url.searchParams.get('t')))],
  ];

  return async function handle(request) {
    try {
      const url = new URL(request.url);
      // Vercel rewrites /api/x → /api?path=x; local dev passes the path through unchanged.
      const path = (url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/\/+$/, '');
      const matches = routes.map(([method, pattern, fn]) => ({ method, fn, m: pattern.exec(path) })).filter((r) => r.m);
      if (!matches.length) throw notFound();
      const route = matches.find((r) => r.method === request.method);
      if (!route) return json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' }, 405);
      await ensureSeed();
      return await route.fn(request, route.m.slice(1), url);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

let app;

/** Production wiring from environment. */
export async function getApp() {
  if (app) return app;
  const seed = JSON.parse(await readFile(join(ROOT, 'seed', 'catalog.json'), 'utf8'));
  if (process.env.DEMO_WHATSAPP) seed.shop.whatsapp = process.env.DEMO_WHATSAPP;
  app = createApp({
    store: getStore(),
    clothsy: getClothsy(),
    limits: config.limits,
    seed,
    demoSellerKey: config.demoSellerKey,
    origin: process.env.PUBLIC_ORIGIN || null,
  });
  return app;
}
