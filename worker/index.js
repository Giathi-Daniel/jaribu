import { createAppFromConfig } from '../lib/app.js';
import { createClothsy } from '../lib/clothsy.js';
import { createConfig } from '../lib/config.js';
import { sniffImage } from '../lib/security.js';
import { createStore } from '../lib/store/index.js';
import { seed } from '../seed/catalog.js';
import { version } from './version.js';

/**
 * Cloudflare Worker entry for the Jaribu API.
 * Settings and secrets arrive as bindings (`env`), set in wrangler.toml and with
 * `wrangler secret put`. The static site lives on GitHub Pages (PUBLIC_SITE_URL),
 * so shipped demo photos are fetched from there when the API needs their bytes.
 */
let app;

function build(env) {
  const config = createConfig(env);
  const readStatic = async (path) => {
    const res = await fetch(`${config.siteUrl}${path}`);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = sniffImage(bytes);
    return type ? { bytes, type } : null;
  };
  return createAppFromConfig(config, { store: createStore(config), clothsy: createClothsy(config), seed, readStatic, version });
}

/** Listing photos never change (new photo = new id), so they're served from Cloudflare's edge cache. */
const IMAGE_PATH = /^\/api\/images\/[A-Za-z0-9]{14}$/;

async function cachedImage(request, ctx, handle) {
  const cache = caches.default;
  const key = new Request(new URL(request.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await handle(request);
  if (response.status === 200) ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    app ??= build(env);
    if (request.method === 'GET' && IMAGE_PATH.test(new URL(request.url).pathname)) return cachedImage(request, ctx, app);
    return app(request);
  },
};
