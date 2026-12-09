import { ClothsyError, friendlyMessage } from 'clothsy-ai';
import { daily, consume, hourly, refund } from './limits.js';
import { HttpError, badRequest, notFound } from './http.js';
import { sha256, signTryOn, verifyTryOn } from './security.js';
import { readJson, writeJson } from './store/index.js';

const PHOTO_TIPS = {
  PERSON_PHOTO_REJECTED: 'Tip: a full-length photo of just you, facing the camera, in good light works best.',
};

/**
 * Try-on orchestration around the Clothsy SDK.
 *
 * Credits are finite, so every path that could spend one is guarded:
 *   cache hit (same photo + same piece)  → free, instant
 *   credit reserve (account.credits)     → pause before the balance hits zero
 *   device/IP/shop/global limits         → refuse before calling the API
 *   idempotency key = photo+piece hash   → a retried request never charges twice
 *   failed try-on                        → limits refunded (Clothsy refunds the credit)
 * The shopper's photo is streamed to Clothsy and never stored here.
 */
export function createTryOnService({ store, clothsy, catalog, credits, limits, readStatic, origin, cacheSeconds, imageIdSeconds }) {
  const keys = {
    result: (hash) => `tryon:result:${hash}`,
    job: (id) => `tryon:job:${id}`,
    garment: (itemId) => `tryon:garment:${itemId}`,
  };

  /** Garment image for the API: public URL when we have one, else an uploaded id (cached 23 h). */
  async function garmentSource(item, requestOrigin) {
    const base = origin || requestOrigin;
    if (item.image.kind === 'static' && base?.startsWith('https://') && !clothsy.demo) {
      return { url: new URL(item.image.path, base).href };
    }
    const cached = await store.get(keys.garment(item.id));
    if (cached) return { imageId: cached };
    const image = item.image.kind === 'static' ? await readStatic(item.image.path) : await catalog.getImage(item.image.id);
    if (!image) throw notFound('This piece has no photo.');
    const { id } = await clothsy.images.upload(image.bytes, { contentType: image.type });
    await store.set(keys.garment(item.id), id, imageIdSeconds);
    return { imageId: id };
  }

  function rulesFor({ device, ip, shopId }) {
    return [
      hourly('tryon-device', device, limits.tryonsPerDeviceHour),
      daily('tryon-device', device, limits.tryonsPerDeviceDay),
      daily('tryon-ip', ip, limits.tryonsPerIpDay),
      daily('tryon-shop', shopId, limits.tryonsPerShopDay),
      daily('tryon-all', 'global', limits.tryonsGlobalDay),
    ];
  }

  const limitMessage = (rule) =>
    rule.name === 'tryon-device'
      ? 'You have used your free try-ons for now. Please come back later.'
      : 'This shop has reached its try-ons for today. Message the seller on WhatsApp instead.';

  /** Maps SDK errors to shopper-safe responses; our own HttpErrors pass through untouched. */
  async function apiCall(fn) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const status = error.status === 429 ? 429 : error.status >= 400 && error.status < 500 && error.status !== 402 ? 422 : 503;
      throw new HttpError(status, error.code ?? 'TRYON_FAILED', friendlyMessage(error), { tip: PHOTO_TIPS[error.code] });
    }
  }

  return {
    /**
     * @param {{item:object, photo:{bytes:Uint8Array,type:string}, consent:boolean, adult:boolean, device:string|null, ip:string, requestOrigin:string}} input
     */
    async start({ item, photo, consent, adult, device, ip, requestOrigin }) {
      if (!consent) throw badRequest('Please agree to your photo being used to create the try-on.', 'CONSENT_REQUIRED');
      if (!adult) throw badRequest('Try-on is only available to adults (18+).', 'ADULT_REQUIRED');
      if (!device) throw badRequest('Please reload the page and try again.', 'DEVICE_REQUIRED');
      if (item.status === 'sold') throw new HttpError(410, 'SOLD', 'This piece has been sold.');

      const hash = sha256(Buffer.concat([Buffer.from(`${item.id}:`), Buffer.from(photo.bytes)]));
      const cached = await readJson(store, keys.result(hash));
      if (cached) return { status: 'success', resultUrl: cached.resultUrl, cached: true, demo: clothsy.demo };

      await credits.assertAvailable();
      const taken = await consume(store, rulesFor({ device, ip, shopId: item.shopId }), { message: limitMessage });
      try {
        const garment = await apiCall(() => garmentSource(item, requestOrigin));
        const person = await apiCall(() => clothsy.images.upload(photo.bytes, { contentType: photo.type }));
        const job = await apiCall(() =>
          clothsy.tryons.create({
            person: { imageId: person.id },
            garment,
            title: item.title.slice(0, 120),
            consent: true,
            idempotencyKey: `jaribu_${hash.slice(0, 40)}`,
          }),
        );
        await writeJson(store, keys.job(job.id), { itemId: item.id, hash, taken }, 3600);
        await Promise.all([catalog.bump(item.id, 'tryons'), credits.invalidate()]);
        return { status: 'pending', id: job.id, token: signTryOn(job.id), demo: clothsy.demo };
      } catch (error) {
        await refund(store, taken);
        throw error;
      }
    },

    async poll(id, token) {
      if (!verifyTryOn(id, token)) throw notFound('Try-on not found.');
      const job = await readJson(store, keys.job(id));
      if (!job) throw notFound('This try-on has expired. Please start again.');

      const tryOn = await apiCall(() => clothsy.tryons.retrieve(id));
      if (tryOn.status === 'success') {
        await writeJson(store, keys.result(job.hash), { resultUrl: tryOn.resultUrl }, cacheSeconds);
        await writeJson(store, keys.job(id), { ...job, resultUrl: tryOn.resultUrl }, 3600);
        return { status: 'success', resultUrl: tryOn.resultUrl, demo: clothsy.demo };
      }
      if (tryOn.status === 'failed') {
        await refund(store, job.taken);
        await store.del(keys.job(id));
        const message = friendlyMessage(new ClothsyError(tryOn.message ?? 'failed', { code: 'TRYON_FAILED' }));
        throw new HttpError(422, 'TRYON_FAILED', message, { tip: PHOTO_TIPS.PERSON_PHOTO_REJECTED });
      }
      return { status: 'pending' };
    },
  };
}
