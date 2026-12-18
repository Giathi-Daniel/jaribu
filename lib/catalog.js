import { Buffer } from 'node:buffer';
import { ADJUSTABLE, CATEGORIES, STRETCH } from '../shared/fit.js';
import { AUDIENCES, LABEL_SYSTEMS, sizeReport } from '../shared/sizes.js';
import { badRequest, HttpError, notFound } from './http.js';
import { newSellerKey, randomId, safeEqual, sha256 } from './security.js';

const SELLER_KEY = /^jk_[A-Za-z0-9_-]{32}$/;
import { readJson, writeJson } from './store/index.js';

export const CONDITIONS = Object.freeze(['like new', 'good', 'well loved']);
export const STATUSES = Object.freeze(['available', 'reserved', 'sold']);
const MEASUREMENTS = Object.freeze(['pitToPit', 'waistFlat', 'hipsFlat', 'length']);
const REQUIRED_MEASUREMENT = { top: 'pitToPit', jacket: 'pitToPit', dress: 'pitToPit', trousers: 'waistFlat', skirt: 'waistFlat' };

const keys = {
  seedVersion: (handle) => `seed:${handle}:version`,
  seedLock: (handle, version) => `seed:${handle}:migrate:${version}`,
  shop: (handle) => `shop:${handle}`,
  sellerKey: (hash) => `sellerkey:${hash}`,
  shopItems: (handle) => `shop:${handle}:items`,
  item: (id) => `item:${id}`,
  image: (id) => `img:${id}`,
  stats: (id) => `stats:${id}`,
};

// ---------------------------------------------------------------- validation

const text = (value, field, { min = 1, max }) => {
  const v = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (v.length < min || v.length > max) throw badRequest(`${field} must be ${min}–${max} characters.`, 'INVALID_FIELD');
  return v;
};
const oneOf = (value, allowed, field) => {
  if (!allowed.includes(value)) throw badRequest(`${field} must be one of: ${allowed.join(', ')}.`, 'INVALID_FIELD');
  return value;
};
const number = (value, field, min, max, { required = false, integer = false } = {}) => {
  if ((value === undefined || value === null || value === '') && !required) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw badRequest(`${field} must be ${integer ? 'a whole number ' : ''}between ${min} and ${max}.`, 'INVALID_FIELD');
  }
  return integer ? n : Math.round(n * 10) / 10;
};

/** Accepts 07XX… / 2547XX… / +2547XX… and stores digits only, ready for wa.me links. */
export function normalizeWhatsapp(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('0')) digits = `254${digits.slice(1)}`;
  if (digits.length < 10 || digits.length > 15) throw badRequest('Enter a WhatsApp number with country code, e.g. +254712345678.', 'INVALID_FIELD');
  return digits;
}

export function validateShop(input) {
  const handle = String(input.handle ?? '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(handle)) {
    throw badRequest('Shop link must be 3–30 letters, numbers or dashes.', 'INVALID_FIELD');
  }
  return {
    handle,
    name: text(input.name, 'Shop name', { min: 2, max: 40 }),
    whatsapp: normalizeWhatsapp(input.whatsapp),
    city: text(input.city ?? 'Nairobi', 'City', { max: 40 }),
  };
}

export function validateItem(input) {
  const category = oneOf(input.category, CATEGORIES, 'Category');
  const item = {
    title: text(input.title, 'Title', { min: 3, max: 80 }),
    category,
    audience: oneOf(input.audience, AUDIENCES, 'Cut'),
    priceKES: number(input.priceKES, 'Price', 1, 1_000_000, { required: true, integer: true }),
    labelSystem: oneOf(input.labelSystem || 'LETTER', LABEL_SYSTEMS, 'Label system'),
    labelSize: input.labelSize ? text(input.labelSize, 'Label size', { max: 6 }).toUpperCase() : '',
    condition: oneOf(input.condition || 'good', CONDITIONS, 'Condition'),
    material: input.material ? text(input.material, 'Material', { max: 40 }) : '',
    stretch: oneOf(input.stretch || 'none', STRETCH, 'Stretch'),
    adjustable: oneOf(input.adjustable || 'none', ADJUSTABLE, 'Adjustable'),
  };
  for (const m of MEASUREMENTS) item[m] = number(input[m], m, 10, 150);
  const required = REQUIRED_MEASUREMENT[category];
  if (!item[required]) throw badRequest(`Add the ${required === 'pitToPit' ? 'pit-to-pit' : 'flat waist'} measurement so buyers can check the fit.`, 'INVALID_FIELD');
  return item;
}

// ---------------------------------------------------------------- catalog

/**
 * @param {{store:object, siteUrl?:string, apiUrl?:string, now?:Function}} deps
 *   siteUrl: where shipped photos are served (GitHub Pages); apiUrl: where stored photos are served (this API).
 *   Both empty means same origin, as in local development.
 */
export function createCatalog({ store, siteUrl = '', apiUrl = '', now = () => Date.now() }) {
  const urlFor = (image) => (image.kind === 'static' ? `${siteUrl}${image.path}` : `${apiUrl}/api/images/${image.id}`);
  const imageUrl = (item) => urlFor(item.image);

  const publicItem = (item) => {
    const { image, modelImage, ...rest } = item;
    return { ...rest, imageUrl: urlFor(image), modelImageUrl: modelImage ? urlFor(modelImage) : null, size: sizeReport(item) };
  };
  const publicShop = ({ handle, name, city, createdAt }) => ({ handle, name, city, createdAt });

  async function getShop(handle) {
    return readJson(store, keys.shop(String(handle).toLowerCase()));
  }

  async function getItem(id) {
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(String(id))) return null;
    return readJson(store, keys.item(id));
  }

  async function requireItem(id) {
    const item = await getItem(id);
    if (!item) throw notFound('This piece is no longer listed.');
    return item;
  }

  async function listItems(handle) {
    const ids = await store.lrange(keys.shopItems(handle));
    const items = await Promise.all(ids.map(getItem));
    return items.filter(Boolean);
  }

  async function saveImage({ bytes, type }) {
    const id = randomId(14);
    await store.set(keys.image(id), JSON.stringify({ type, data: Buffer.from(bytes).toString('base64') }));
    return id;
  }

  async function getImage(id) {
    if (!/^[A-Za-z0-9]{14}$/.test(String(id))) return null;
    const record = await readJson(store, keys.image(id));
    return record ? { type: record.type, bytes: Buffer.from(record.data, 'base64') } : null;
  }

  async function addItem(handle, fields, image, id = randomId(10)) {
    const item = { id, shopId: handle, ...fields, status: 'available', image, createdAt: new Date(now()).toISOString() };
    await writeJson(store, keys.item(id), item);
    await store.lpush(keys.shopItems(handle), id);
    return item;
  }

  return {
    imageUrl,
    publicItem,
    publicShop,
    getShop,
    getItem,
    requireItem,
    listItems,
    getImage,

    async createShop(input) {
      const fields = validateShop(input);
      const sellerKey = newSellerKey();
      const shop = { ...fields, sellerKeyHash: sha256(sellerKey), keyVersion: 1, createdAt: new Date(now()).toISOString() };
      if (!(await store.setnx(keys.shop(fields.handle), JSON.stringify(shop)))) {
        throw new HttpError(409, 'HANDLE_TAKEN', 'That shop link is taken. Try another.');
      }
      await store.set(keys.sellerKey(shop.sellerKeyHash), fields.handle);
      return { shop, sellerKey };
    },

    /** Seller key → shop, or null. Keys are looked up by hash; the key itself is never stored. */
    async login(sellerKey) {
      if (!SELLER_KEY.test(String(sellerKey))) return null;
      const hash = sha256(sellerKey);
      const handle = await store.get(keys.sellerKey(hash));
      const shop = handle && (await getShop(handle));
      return shop && safeEqual(shop.sellerKeyHash, hash) ? shop : null;
    },

    /** New key, bumped key version: the old key and every session minted from it stop working. */
    async rotateKey(shop) {
      const sellerKey = newSellerKey();
      const next = { ...shop, sellerKeyHash: sha256(sellerKey), keyVersion: (shop.keyVersion ?? 1) + 1 };
      await store.set(keys.sellerKey(next.sellerKeyHash), shop.handle);
      await writeJson(store, keys.shop(shop.handle), next);
      await store.del(keys.sellerKey(shop.sellerKeyHash));
      return { shop: next, sellerKey };
    },

    async createItem(shop, input, photo) {
      const fields = validateItem(input);
      return addItem(shop.handle, fields, { kind: 'stored', id: await saveImage(photo) });
    },

    // Ownership is enforced by the gateway before these run; they act on an item already proven to be the caller's.
    async setStatus(item, status) {
      const next = { ...item, status: oneOf(status, STATUSES, 'Status') };
      await writeJson(store, keys.item(item.id), next);
      return next;
    },

    async removeItem(item) {
      await store.lrem(keys.shopItems(item.shopId), item.id);
      await store.del(keys.item(item.id));
      if (item.image.kind === 'stored') await store.del(keys.image(item.image.id));
      if (item.modelImage) await store.del(keys.image(item.modelImage.id));
      await Promise.all([store.del(keys.stats(item.id)), store.del(`tryon:garment:${item.id}`)]);
    },

    /** Saves an on-model photo for a piece, replacing any earlier one. */
    async setModelImage(item, image) {
      const id = await saveImage(image);
      const current = (await getItem(item.id)) ?? item;
      if (current.modelImage) await store.del(keys.image(current.modelImage.id));
      const next = { ...current, modelImage: { kind: 'stored', id } };
      await writeJson(store, keys.item(item.id), next);
      return next;
    },

    bump: (id, field) => store.hincrby(keys.stats(id), field, 1),
    stats: (id) => store.hgetall(keys.stats(id)),

    /**
     * Idempotent demo shop so reviewers always land on a stocked store.
     * Uses fixed item ids and static photos shipped with the app. When `seed.version`
     * changes, seeded pieces (static photos) are replaced; pieces a seller added stay.
     */
    async ensureSeed(seed, demoSellerKey) {
      const handle = seed.shop.handle;
      const version = String(seed.version ?? 1);
      const addSeedItems = async () => {
        for (const entry of [...seed.items].reverse()) {
          const { id, photo, ...fields } = entry;
          await addItem(handle, validateItem(fields), { kind: 'static', path: `/seed/${photo}` }, id);
        }
        await store.set(keys.seedVersion(handle), version);
      };

      const existing = await getShop(handle);
      if (existing) {
        // Keep the demo shop's contact number in step with config (DEMO_WHATSAPP).
        const whatsapp = validateShop(seed.shop).whatsapp;
        if (existing.whatsapp !== whatsapp) await store.set(keys.shop(handle), JSON.stringify({ ...existing, whatsapp }));
      } else {
        const sellerKeyHash = sha256(demoSellerKey ?? newSellerKey());
        const shop = { ...validateShop(seed.shop), sellerKeyHash, keyVersion: 1, createdAt: new Date(now()).toISOString() };
        if (!(await store.setnx(keys.shop(handle), JSON.stringify(shop)))) return;
        await store.set(keys.sellerKey(sellerKeyHash), handle);
        return addSeedItems();
      }
      if ((await store.get(keys.seedVersion(handle))) === version) return;
      // One instance migrates; others see the lock and leave it. The lock expires,
      // so a swap that fails half-way is retried instead of being stuck.
      if (!(await store.setnx(keys.seedLock(handle, version), '1', 120))) return;
      for (const item of await listItems(handle)) {
        if (item.image?.kind === 'static' && item.image.path.startsWith('/seed/')) await this.removeItem(item);
      }
      await addSeedItems();
    },
  };
}
