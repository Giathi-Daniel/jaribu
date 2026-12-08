import { Clothsy } from 'clothsy-ai';
import { config } from './config.js';
import { randomId } from './security.js';

/**
 * Stand-in with the SDK's shape, used when no API key is set: the whole app stays
 * runnable for reviewers and in tests, and the UI says clearly it is a demo result.
 * It "dresses" the shopper by returning the garment photo after a short delay.
 */
export function createDemoClothsy({ delayMs = 2500, now = () => Date.now() } = {}) {
  const images = new Map();
  const tryons = new Map();
  return {
    demo: true,
    images: {
      async upload(bytes, { contentType = 'image/jpeg' } = {}) {
        const id = `img_demo_${randomId(12)}`;
        images.set(id, `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`);
        return { id, expiresAt: new Date(now() + 86_400_000).toISOString() };
      },
    },
    tryons: {
      async create({ garment, consent }) {
        if (consent !== true) throw Object.assign(new Error('consent required'), { code: 'CONSENT_REQUIRED' });
        const id = `tryon_demo_${randomId(12)}`;
        tryons.set(id, { at: now(), resultUrl: garment.url ?? images.get(garment.imageId) });
        return { id, status: 'pending' };
      },
      async retrieve(id) {
        const job = tryons.get(id);
        if (!job) throw Object.assign(new Error('not found'), { code: 'NOT_FOUND', status: 404 });
        const done = now() - job.at >= delayMs;
        return { id, status: done ? 'success' : 'pending', resultUrl: done ? job.resultUrl : null };
      },
    },
  };
}

let client;

/** The real SDK client when a key is configured; the demo stand-in otherwise. */
export function getClothsy() {
  client ??= config.clothsyKey ? Object.assign(new Clothsy({ apiKey: config.clothsyKey, maxRetries: 2 }), { demo: false }) : createDemoClothsy();
  return client;
}
