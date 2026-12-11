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

export default {
  async fetch(request, env) {
    app ??= build(env);
    return app(request);
  },
};
