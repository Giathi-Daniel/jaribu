import { ADJUSTABLE, CATEGORIES, STRETCH } from '../shared/fit.js';
import { AUDIENCES, LABEL_SYSTEMS } from '../shared/sizes.js';
import { CONDITIONS, STATUSES } from './catalog.js';
import { badRequest, notFound, unauthorized } from './http.js';
import { daily, perMinute, perWindow, usage } from './limits.js';
import { object } from './gateway/schema.js';

/** Reusable field schemas. Patterns are anchored allow-lists. */
const S = {
  handle: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$', description: 'Shop link, e.g. kona-thrift' },
  itemId: { type: 'string', pattern: '^[A-Za-z0-9_-]{4,40}$' },
  imageId: { type: 'string', pattern: '^[A-Za-z0-9]{14}$' },
  tryOnId: { type: 'string', pattern: '^[A-Za-z0-9_-]{4,80}$' },
  tryOnToken: { type: 'string', pattern: '^\\d{10}\\.[A-Za-z0-9_-]{43}$', description: 'Capability returned when the try-on started' },
  sellerKey: { type: 'string', pattern: '^jk_[A-Za-z0-9_-]{32}$' },
  measurement: { type: 'number', minimum: 10, maximum: 150, description: 'Centimetres, measured flat' },
};

const shopFields = object(
  {
    handle: S.handle,
    name: { type: 'string', minLength: 2, maxLength: 40 },
    whatsapp: { type: 'string', pattern: '^[+0-9 ()-]{7,20}$', description: 'With country code, e.g. +254712345678' },
    city: { type: 'string', minLength: 1, maxLength: 40 },
  },
  ['handle', 'name', 'whatsapp'],
);

const itemFields = object(
  {
    title: { type: 'string', minLength: 3, maxLength: 80 },
    category: { type: 'string', enum: CATEGORIES },
    audience: { type: 'string', enum: AUDIENCES },
    priceKES: { type: 'integer', minimum: 1, maximum: 1_000_000 },
    labelSystem: { type: 'string', enum: LABEL_SYSTEMS },
    labelSize: { type: 'string', pattern: '^[A-Za-z0-9]{1,6}$' },
    condition: { type: 'string', enum: CONDITIONS },
    material: { type: 'string', pattern: "^[A-Za-z0-9 %,.'/&+-]{1,40}$", description: 'From the care label, e.g. 98% cotton, 2% elastane' },
    stretch: { type: 'string', enum: STRETCH, description: 'How much the fabric gives when pulled' },
    adjustable: { type: 'string', enum: ADJUSTABLE, description: 'A closure that changes the fit' },
    pitToPit: S.measurement,
    waistFlat: S.measurement,
    hipsFlat: S.measurement,
    length: S.measurement,
  },
  ['title', 'category', 'audience', 'priceKES'],
);

/**
 * The API contract. Each entry is enforced by the gateway and published as OpenAPI.
 * `owns` turns on object-level authorisation for the `{id}` in the path.
 */
export function createRoutes({ catalog, tryons, sessions, store, limits, clothsy, access = { enabled: false }, siteUrl = '', openapi }) {
  const session = (shop) => sessions.issue({ shop: shop.handle, keyVersion: shop.keyVersion });
  const withStats = async (item) => ({ ...catalog.publicItem(item), stats: await catalog.stats(item.id) });

  return [
    {
      id: 'health', method: 'GET', path: '/health', tag: 'System', summary: 'Liveness and mode (live or demo)',
      handler: () => ({ ok: true, mode: clothsy.demo ? 'demo' : 'live', access: access.enabled ? 'code' : 'open' }),
    },
    {
      id: 'openapi', method: 'GET', path: '/openapi.json', tag: 'System', summary: 'This document',
      handler: () => openapi(),
    },

    // ------------------------------------------------------------ sellers
    {
      id: 'createShop', method: 'POST', path: '/shops', tag: 'Sellers', status: 201,
      summary: 'Open a shop. Returns the seller key once, plus a 15-minute session.',
      body: { type: 'json', schema: shopFields },
      rate: (ctx) => [daily('shops', ctx.ip, limits.shopsPerIpDay)],
      rateMessage: () => 'Too many new shops from this network today.',
      handler: async ({ body }) => {
        const { shop, sellerKey } = await catalog.createShop(body);
        return { shop: catalog.publicShop(shop), sellerKey, session: session(shop) };
      },
    },
    {
      id: 'createSession', method: 'POST', path: '/sessions', tag: 'Sellers', status: 201,
      summary: 'Exchange the seller key for a 15-minute session token',
      body: { type: 'json', schema: object({ sellerKey: S.sellerKey }, ['sellerKey']) },
      // Credential-stuffing guard: 10 attempts per network per 15 minutes.
      rate: (ctx) => [perWindow('login', ctx.ip, limits.loginsPerIpWindow, 900)],
      rateMessage: () => 'Too many sign-in attempts. Please wait 15 minutes.',
      handler: async ({ body }) => {
        const shop = await catalog.login(body.sellerKey);
        if (!shop) throw unauthorized();
        return { shop: catalog.publicShop(shop), session: session(shop) };
      },
    },
    {
      id: 'getStudio', method: 'GET', path: '/studio', tag: 'Sellers', auth: 'seller',
      summary: "The signed-in seller's shop, pieces, stats and try-on usage",
      handler: async ({ seller }) => {
        const items = await Promise.all((await catalog.listItems(seller.handle)).map(withStats));
        return {
          shop: { ...catalog.publicShop(seller), whatsapp: seller.whatsapp },
          items,
          tryons: {
            usedToday: await usage(store, daily('tryon-shop', seller.handle, limits.tryonsPerShopDay)),
            dailyAllowance: limits.tryonsPerShopDay,
          },
          modelPhoto: await tryons.modelPhotoStatus(seller),
          mode: clothsy.demo ? 'demo' : 'live',
        };
      },
    },
    {
      id: 'rotateKey', method: 'POST', path: '/studio/key', tag: 'Sellers', auth: 'seller', status: 201,
      summary: 'Issue a new seller key. The old key and all its sessions stop working immediately.',
      handler: async ({ seller }) => {
        const { shop, sellerKey } = await catalog.rotateKey(seller);
        return { sellerKey, session: session(shop) };
      },
    },
    {
      id: 'createItem', method: 'POST', path: '/items', tag: 'Sellers', auth: 'seller', status: 201,
      summary: 'List a piece with its photo and flat measurements',
      maxBytes: 6 * 1024 * 1024,
      body: { type: 'multipart', schema: itemFields, files: { photo: { required: true } } },
      rate: (ctx) => [daily('items', ctx.seller.handle, limits.itemsPerShopDay)],
      rateMessage: () => 'Daily listing limit reached for this shop.',
      handler: async ({ seller, body: { files, ...fields } }) => ({ item: catalog.publicItem(await catalog.createItem(seller, fields, files.photo)) }),
    },
    {
      id: 'updateItem', method: 'PATCH', path: '/items/{id}', tag: 'Sellers', auth: 'seller', owns: 'item',
      summary: 'Mark a piece available, reserved or sold',
      params: { id: S.itemId },
      body: { type: 'json', schema: object({ status: { type: 'string', enum: STATUSES } }, ['status']) },
      handler: async ({ resource, body }) => ({ item: catalog.publicItem(await catalog.setStatus(resource, body.status)) }),
    },
    {
      id: 'deleteItem', method: 'DELETE', path: '/items/{id}', tag: 'Sellers', auth: 'seller', owns: 'item',
      summary: 'Remove a piece and its photo',
      params: { id: S.itemId },
      handler: async ({ resource }) => {
        await catalog.removeItem(resource);
        return { ok: true };
      },
    },

    // ------------------------------------------------------------ shoppers
    {
      id: 'getShop', method: 'GET', path: '/shops/{handle}', tag: 'Shoppers', summary: 'A shop and its pieces (no seller contact details)',
      params: { handle: S.handle },
      handler: async ({ params }) => {
        const shop = await catalog.getShop(params.handle);
        if (!shop) throw notFound('Shop not found.');
        return { shop: catalog.publicShop(shop), items: (await catalog.listItems(shop.handle)).map(catalog.publicItem) };
      },
    },
    {
      id: 'getItem', method: 'GET', path: '/items/{id}', tag: 'Shoppers', summary: 'One piece with its real-size report',
      params: { id: S.itemId },
      handler: async ({ params }) => {
        const item = await catalog.requireItem(params.id);
        await catalog.bump(item.id, 'views');
        return { item: catalog.publicItem(item), shop: catalog.publicShop(await catalog.getShop(item.shopId)) };
      },
    },
    {
      id: 'reserveItem', method: 'POST', path: '/items/{id}/reserve', tag: 'Shoppers',
      summary: "WhatsApp link to the seller for a piece, or a whole look from one shop. The only place the seller's number is revealed.",
      params: { id: S.itemId },
      body: { type: 'json', schema: object({ with: { type: 'array', items: S.itemId, maxItems: 2, uniqueItems: true, description: 'Other pieces from the same shop in this look' } }) },
      rate: (ctx) => [perMinute('reserve', ctx.ip, 10)],
      handler: async ({ params, body, url }) => {
        const ids = [params.id, ...(body.with ?? []).filter((id) => id !== params.id)];
        const items = await Promise.all(ids.map((id) => catalog.requireItem(id)));
        if (items.some((i) => i.shopId !== items[0].shopId)) throw badRequest('A look must come from one shop.', 'DIFFERENT_SHOP');
        const unavailable = items.find((i) => i.status !== 'available');
        if (unavailable) throw badRequest(`“${unavailable.title}” is already reserved or sold.`, 'NOT_AVAILABLE');
        const shop = await catalog.getShop(items[0].shopId);
        await Promise.all(items.map((i) => catalog.bump(i.id, 'reserves')));
        const site = siteUrl || url.origin;
        const lines = items.map((i) => `• ${i.title}: KES ${i.priceKES.toLocaleString('en-KE')} ${site}/item/?id=${i.id}`);
        const total = items.reduce((sum, i) => sum + i.priceKES, 0);
        const text = items.length === 1
          ? `Hi ${shop.name}! I'd like to reserve "${items[0].title}" (KES ${total.toLocaleString('en-KE')}). ${site}/item/?id=${items[0].id}\nI checked the fit on Jaribu.`
          : `Hi ${shop.name}! I'd like to reserve this look (KES ${total.toLocaleString('en-KE')} total):\n${lines.join('\n')}\nI tried it on with Jaribu.`;
        return { whatsappUrl: `https://wa.me/${shop.whatsapp}?text=${encodeURIComponent(text)}` };
      },
    },
    {
      id: 'getImage', method: 'GET', path: '/images/{id}', tag: 'Shoppers', summary: 'A listing photo',
      params: { id: S.imageId },
      handler: async ({ params }) => {
        const image = await catalog.getImage(params.id);
        if (!image) throw notFound('Image not found.');
        return new Response(image.bytes, {
          headers: { 'Content-Type': image.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
        });
      },
    },
    {
      id: 'startTryOn', method: 'POST', path: '/tryons', tag: 'Try-on', access: true,
      status: (result) => (result.status === 'pending' ? 202 : 200),
      responds: { 202: 'Started; poll getTryOn', 200: 'Served from cache' },
      summary: 'Start a try-on with the Clothsy API. Requires consent and 18+. Cached results return 200 instantly.',
      maxBytes: 6 * 1024 * 1024,
      body: {
        type: 'multipart',
        schema: object({ itemId: S.itemId, consent: { type: 'boolean' }, adult: { type: 'boolean' } }, ['itemId', 'consent', 'adult']),
        files: { photo: { required: true } },
      },
      handler: async ({ body, device, ip, access: invited }) => {
        const item = await catalog.requireItem(body.itemId);
        return tryons.start({ item, photo: body.files.photo, consent: body.consent, adult: body.adult, device, ip, invited: Boolean(invited) });
      },
    },
    {
      id: 'getTryOn', method: 'GET', path: '/tryons/{id}', tag: 'Try-on', summary: 'Poll a try-on. Needs the capability token from startTryOn.',
      params: { id: S.tryOnId },
      query: { t: S.tryOnToken },
      requiredQuery: ['t'],
      handler: ({ params, query }) => tryons.poll(params.id, query.t),
    },
    {
      id: 'layerTryOn', method: 'POST', path: '/tryons/{id}/layers', tag: 'Try-on', access: true, status: (r) => (r.status === 'pending' ? 202 : 200),
      responds: { 202: 'Started; poll getTryOn with the new id', 200: 'Served from cache' },
      summary: 'Complete the look: try another piece from the same shop on top of a finished try-on. Needs that try-on\'s token.',
      params: { id: S.tryOnId },
      body: { type: 'json', schema: object({ t: S.tryOnToken, itemId: S.itemId }, ['t', 'itemId']) },
      handler: async ({ params, body, device, ip, access: invited }) => {
        const item = await catalog.requireItem(body.itemId);
        return tryons.layer({ baseId: params.id, baseToken: body.t, item, device, ip, invited: Boolean(invited) });
      },
    },

    // ------------------------------------------------------------ model shots (sellers)
    {
      id: 'setModelPhoto', method: 'POST', path: '/studio/model', tag: 'Sellers', auth: 'seller', status: 201,
      summary: "Upload the seller's own photo for model shots. Held by Clothsy for 24 h; Jaribu stores only the upload id.",
      maxBytes: 6 * 1024 * 1024,
      body: { type: 'multipart', schema: object({ consent: { type: 'boolean' }, adult: { type: 'boolean' } }, ['consent', 'adult']), files: { photo: { required: true } } },
      rate: (ctx) => [daily('model-photo', ctx.seller.handle, 10)],
      handler: ({ seller, body }) => tryons.setModelPhoto({ shop: seller, photo: body.files.photo, consent: body.consent, adult: body.adult }),
    },
    {
      id: 'createModelShot', method: 'POST', path: '/items/{id}/model-shot', tag: 'Sellers', auth: 'seller', owns: 'item', access: true, status: 202,
      summary: "Turn a flat-lay into an on-model photo using the seller's model photo. Saved to the listing when done; poll getTryOn.",
      params: { id: S.itemId },
      handler: ({ seller, resource }) => tryons.modelShot({ shop: seller, item: resource }),
    },
  ];
}

