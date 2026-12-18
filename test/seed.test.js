import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCatalog } from '../lib/catalog.js';
import { createMemoryStore } from '../lib/store/memory.js';
import { seed as live } from '../seed/catalog.js';

const v1 = {
  version: 1,
  shop: { handle: 'demo-shop', name: 'Demo Shop', city: 'Nairobi', whatsapp: '254700000000' },
  items: [{ id: 'oldpiece01', photo: 'old.jpg', title: 'Old placeholder tee', category: 'top', audience: 'mens', priceKES: 500, pitToPit: 50 }],
};
const v2 = { ...v1, version: 2, items: [{ id: 'newpiece01', photo: 'new.jpg', title: 'Real measured tee', category: 'top', audience: 'mens', priceKES: 900, pitToPit: 52 }] };
const ids = async (catalog) => (await catalog.listItems('demo-shop')).map((i) => i.id);

describe('demo shop seeding', () => {
  it('swaps seeded pieces when the version changes and keeps what a seller added', async () => {
    const catalog = createCatalog({ store: createMemoryStore() });
    await catalog.ensureSeed(v1, 'jk_' + 'a'.repeat(32));
    const shop = await catalog.getShop('demo-shop');
    const own = await catalog.createItem(shop, { title: 'Seller added skirt', category: 'skirt', audience: 'womens', priceKES: 700, waistFlat: 35 }, { bytes: new Uint8Array([0xff, 0xd8, 0xff]), type: 'image/jpeg' });

    await catalog.ensureSeed(v1, 'jk_' + 'a'.repeat(32)); // same version: nothing changes
    assert.deepEqual(await ids(catalog), [own.id, 'oldpiece01']);

    await catalog.ensureSeed(v2, 'jk_' + 'a'.repeat(32));
    assert.deepEqual(await ids(catalog), ['newpiece01', own.id]);
    assert.equal(await catalog.getItem('oldpiece01'), null);
  });

  it('keeps the demo shop number in step with config', async () => {
    const catalog = createCatalog({ store: createMemoryStore() });
    await catalog.ensureSeed(v1, null);
    await catalog.ensureSeed({ ...v1, shop: { ...v1.shop, whatsapp: '0712345678' } }, null);
    assert.equal((await catalog.getShop('demo-shop')).whatsapp, '254712345678');
    assert.deepEqual(await ids(catalog), ['oldpiece01']); // pieces untouched
  });

  it('ships a live seed whose every piece validates and has a photo', async () => {
    const { readFile } = await import('node:fs/promises');
    const catalog = createCatalog({ store: createMemoryStore() });
    await catalog.ensureSeed(live, null);
    assert.equal((await catalog.listItems(live.shop.handle)).length, live.items.length);
    for (const { photo } of live.items) assert.ok((await readFile(new URL(`../public/seed/${photo}`, import.meta.url))).length > 10_000);
  });
});
