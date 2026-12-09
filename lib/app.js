import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCatalog } from './catalog.js';
import { getClothsy } from './clothsy.js';
import { config } from './config.js';
import { createCreditGuard } from './credits.js';
import { createGateway } from './gateway/index.js';
import { buildOpenApi } from './gateway/openapi.js';
import { createRoutes } from './routes.js';
import { sniffImage } from './security.js';
import { createSessions } from './sessions.js';
import { getStore } from './store/index.js';
import { createTryOnService } from './tryon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');

/** Reads a shipped static image (demo shop photos) without allowing path traversal. */
export async function readPublicImage(path) {
  const full = normalize(join(PUBLIC_DIR, path));
  if (!full.startsWith(PUBLIC_DIR + sep)) return null;
  const bytes = new Uint8Array(await readFile(full).catch(() => new Uint8Array()));
  const type = sniffImage(bytes);
  return type ? { bytes, type } : null;
}

/**
 * Builds the request handler. Every dependency is injected, so tests run the real
 * gateway and routes against an in-memory store and the demo try-on client.
 */
export function createApp({ store, clothsy, limits, seed, demoSellerKey, tokenSecret = config.tokenSecret, readStatic = readPublicImage, origin = null, version = '1.0.0' }) {
  const catalog = createCatalog({ store });
  const sessions = createSessions({ secret: tokenSecret });
  const credits = createCreditGuard({ clothsy, store, reserve: limits.creditReserve });
  const tryons = createTryOnService({
    store,
    clothsy,
    catalog,
    credits,
    limits,
    readStatic,
    origin,
    cacheSeconds: config.resultCacheSeconds,
    imageIdSeconds: config.imageIdCacheSeconds,
  });

  let doc;
  const routes = createRoutes({ catalog, tryons, sessions, credits, store, limits, clothsy, origin, openapi: () => (doc ??= buildOpenApi(routes, { version })) });
  const gateway = createGateway({ routes, store, sessions, limits, loaders: { shop: catalog.getShop, item: catalog.getItem } });

  let seeded = null;
  const ensureSeed = () => (seeded ??= seed ? catalog.ensureSeed(seed, demoSellerKey) : Promise.resolve());

  const handle = async (request) => {
    await ensureSeed();
    return gateway(request);
  };
  handle.routes = routes;
  return handle;
}

let app;

/** Production wiring from environment. */
export async function getApp() {
  if (app) return app;
  const seed = JSON.parse(await readFile(join(ROOT, 'seed', 'catalog.json'), 'utf8'));
  if (process.env.DEMO_WHATSAPP) seed.shop.whatsapp = process.env.DEMO_WHATSAPP;
  const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  app = createApp({
    store: getStore(),
    clothsy: getClothsy(),
    limits: config.limits,
    seed,
    demoSellerKey: config.demoSellerKey,
    origin: process.env.PUBLIC_ORIGIN || null,
    version,
  });
  return app;
}
