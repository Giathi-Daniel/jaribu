import { createAccess } from './access.js';
import { createCatalog } from './catalog.js';
import { IMAGE_ID_CACHE_SECONDS, RESULT_CACHE_SECONDS } from './config.js';
import { createCreditGuard } from './credits.js';
import { createGateway } from './gateway/index.js';
import { buildOpenApi } from './gateway/openapi.js';
import { createRoutes } from './routes.js';
import { createTryOnTokens } from './security.js';
import { createSessions } from './sessions.js';
import { createTryOnService } from './tryon.js';

/**
 * Builds the request handler: `(Request) => Promise<Response>`.
 * Platform-neutral: the Node dev server and the Cloudflare Worker both call this,
 * each supplying its own store, Clothsy client and way to read shipped photos.
 * Tests run the real gateway and routes against an in-memory store and the demo client.
 */
export function createApp({
  store,
  clothsy,
  limits,
  seed,
  readStatic,
  tokenSecret,
  demoSellerKey = null,
  accessCodes = '',
  siteUrl = '',
  apiUrl = '',
  allowedOrigins = [],
  ipHeader = 'x-forwarded-for',
  version = '1.0.0',
  fetchImpl = (...args) => fetch(...args),
}) {
  const catalog = createCatalog({ store, siteUrl, apiUrl });
  const access = createAccess(accessCodes);
  const sessions = createSessions({ secret: tokenSecret });
  const credits = createCreditGuard({ clothsy, store, reserve: limits.creditReserve });
  const tryons = createTryOnService({
    store,
    clothsy,
    catalog,
    credits,
    limits,
    tokens: createTryOnTokens(tokenSecret),
    siteUrl,
    readStatic,
    fetchImpl,
    cacheSeconds: RESULT_CACHE_SECONDS,
    imageIdSeconds: IMAGE_ID_CACHE_SECONDS,
  });

  let doc;
  const routes = createRoutes({ catalog, tryons, sessions, store, limits, clothsy, access, siteUrl, openapi: () => (doc ??= buildOpenApi(routes, { version })) });
  const gateway = createGateway({ routes, store, sessions, limits, access, allowedOrigins, ipHeader, loaders: { shop: catalog.getShop, item: catalog.getItem } });

  // Topping up the demo shop must never take requests down with it: on failure it is
  // logged (visible in the Worker's logs) and retried on a later request.
  let seeded = null;
  const ensureSeed = () =>
    (seeded ??= (seed ? catalog.ensureSeed(seed, demoSellerKey) : Promise.resolve()).catch((error) => {
      console.error('Demo shop seeding failed:', error?.message ?? error);
      seeded = null;
    }));

  const handle = async (request) => {
    await ensureSeed();
    return gateway(request);
  };
  handle.routes = routes;
  return handle;
}

/** Wires an app from a config object (see createConfig) plus platform pieces. */
export function createAppFromConfig(config, { store, clothsy, seed, readStatic, version }) {
  const demoSeed = config.demoWhatsapp ? { ...seed, shop: { ...seed.shop, whatsapp: config.demoWhatsapp } } : seed;
  return createApp({
    store,
    clothsy,
    limits: config.limits,
    seed: demoSeed,
    readStatic,
    version,
    tokenSecret: config.tokenSecret,
    demoSellerKey: config.demoSellerKey,
    accessCodes: config.accessCodes,
    siteUrl: config.siteUrl,
    apiUrl: config.apiUrl,
    allowedOrigins: config.allowedOrigins,
    ipHeader: config.ipHeader,
  });
}
