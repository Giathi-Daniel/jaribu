import { Buffer } from 'node:buffer';
import { ClothsyError, friendlyMessage } from 'clothsy-ai';
import { HttpError, badRequest, notFound } from './http.js';
import { consume, daily, hourly, refund } from './limits.js';
import { sha256, sniffImage } from './security.js';
import { readJson, writeJson } from './store/index.js';

const PHOTO_TIPS = {
  PERSON_PHOTO_REJECTED: 'Tip: a full-length photo of just you, facing the camera, in good light works best.',
};
/** Shown when Clothsy refuses the garment itself, so the buyer isn't told to change their own photo. */
const PIECE_REFUSED = "This piece can't be tried on. Try another piece from the shop.";
const JOB_TTL_SECONDS = 3600;
const MAX_RESULT_BYTES = 8 * 1024 * 1024;
const MAX_LOOK_PIECES = 3;

/**
 * Try-on orchestration around the Clothsy SDK. Three ways to spend a credit:
 *
 *   start      a shopper's photo + a piece
 *   layer      "complete the look": a second piece on top of a finished try-on,
 *              using that result as the new person image (outfit try-on)
 *   modelShot  a seller's own photo + their flat-lay → a permanent on-model listing photo
 *
 * Every path is guarded the same way:
 *   result cache (same input)       → free, instant
 *   credit reserve (account.credits) → pause before the balance hits zero
 *   device/IP/shop/global limits    → refuse before calling the API
 *   idempotency key from the input  → a retried request never charges twice
 *   failure                         → limits refunded (Clothsy refunds the credit)
 * Shopper photos go straight to Clothsy and are never stored here.
 */
export function createTryOnService({ store, clothsy, catalog, credits, limits, tokens, siteUrl = '', readStatic, cacheSeconds, imageIdSeconds, fetchImpl = fetch }) {
  const keys = {
    result: (hash) => `tryon:result:${hash}`,
    job: (id) => `tryon:job:${id}`,
    garment: (itemId) => `tryon:garment:${itemId}`,
    model: (shop) => `model:${shop}`,
  };

  /** Maps SDK errors to shopper-safe responses; our own HttpErrors pass through untouched. */
  async function apiCall(fn, { garment = null } = {}) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (garment && refusesPiece(error, garment)) throw new HttpError(422, 'PIECE_REFUSED', PIECE_REFUSED);
      const status = error.status === 429 ? 429 : error.status >= 400 && error.status < 500 && error.status !== 402 ? 422 : 503;
      throw new HttpError(status, error.code ?? 'TRYON_FAILED', friendlyMessage(error), { tip: PHOTO_TIPS[error.code] });
    }
  }

  /**
   * A 4xx that isn't about the account (key, credits, rate) and has no shopper message of its
   * own. On the garment upload any such refusal is about the piece; on create, only unmapped ones.
   */
  function refusesPiece(error, stage) {
    if (!(error instanceof ClothsyError) || !(error.status >= 400 && error.status < 500)) return false;
    if ([401, 402, 429].includes(error.status)) return false;
    return stage === 'upload' || friendlyMessage(error) === friendlyMessage(null);
  }

  /** Garment for the API: a public HTTPS URL for shipped photos, otherwise an uploaded id (cached 23 h). */
  async function garmentSource(item) {
    if (item.image.kind === 'static' && siteUrl.startsWith('https://') && !clothsy.demo) {
      return { url: `${siteUrl}${item.image.path}` };
    }
    const cached = await store.get(keys.garment(item.id));
    if (cached) return { imageId: cached };
    const image = item.image.kind === 'static' ? await readStatic(item.image.path) : await catalog.getImage(item.image.id);
    if (!image) throw notFound('This piece has no photo.');
    const { id } = await clothsy.images.upload(image.bytes, { contentType: image.type });
    await store.set(keys.garment(item.id), id, imageIdSeconds);
    return { imageId: id };
  }

  // Invited testers (a valid access code) skip the per-device caps: their code has its own
  // daily cap in the gateway, and the IP, shop and global caps below still apply.
  const shopperRules = ({ device, ip, shopId, invited = false }) => [
    ...(invited ? [] : [hourly('tryon-device', device, limits.tryonsPerDeviceHour), daily('tryon-device', device, limits.tryonsPerDeviceDay)]),
    daily('tryon-ip', ip, limits.tryonsPerIpDay),
    daily('tryon-shop', shopId, limits.tryonsPerShopDay),
    daily('tryon-all', 'global', limits.tryonsGlobalDay),
  ];
  const sellerRules = ({ shopId }) => [daily('tryon-shop', shopId, limits.tryonsPerShopDay), daily('tryon-all', 'global', limits.tryonsGlobalDay)];

  const limitMessage = (rule) =>
    rule.name === 'tryon-device'
      ? 'You have used your free try-ons for now. Please come back later.'
      : 'This shop has reached its try-ons for today. Message the seller on WhatsApp instead.';

  /** Shared path for every credit-spending call. `person` is a thunk so nothing is uploaded on a cache hit. */
  async function launch({ item, person, hash, rules, job }) {
    const cached = job.purpose !== 'model' && (await readJson(store, keys.result(hash)));
    if (cached) {
      // Hand back the original try-on's handle while it lives, so a cached result can still be layered on.
      const alive = cached.jobId && (await store.get(keys.job(cached.jobId)));
      const handle = alive ? { id: cached.jobId, token: tokens.sign(cached.jobId) } : {};
      return { status: 'success', resultUrl: cached.resultUrl, items: cached.items ?? job.items, cached: true, demo: clothsy.demo, ...handle };
    }

    await credits.assertAvailable();
    const taken = await consume(store, rules, { message: limitMessage });
    try {
      const garment = await apiCall(() => garmentSource(item), { garment: 'upload' });
      const personSource = await apiCall(person);
      const created = await apiCall(() =>
        clothsy.tryons.create({
          person: personSource,
          garment,
          title: item.title.slice(0, 120),
          consent: true,
          idempotencyKey: `jaribu_${hash.slice(0, 40)}`,
        }),
        { garment: 'create' },
      );
      await writeJson(store, keys.job(created.id), { ...job, itemId: item.id, hash, taken }, JOB_TTL_SECONDS);
      await Promise.all([job.purpose !== 'model' && catalog.bump(item.id, 'tryons'), credits.invalidate()]);
      return { status: 'pending', id: created.id, token: tokens.sign(created.id), demo: clothsy.demo };
    } catch (error) {
      await refund(store, taken);
      throw error;
    }
  }

  /** Downloads a finished result. The URL comes from Clothsy's own response, never from a client (no SSRF). */
  async function downloadResult(url) {
    if (url.startsWith('data:') && clothsy.demo) {
      const [meta, data] = url.split(',');
      const bytes = new Uint8Array(Buffer.from(data, meta.endsWith(';base64') ? 'base64' : 'utf8'));
      return { bytes, type: sniffImage(bytes) };
    }
    if (!url.startsWith('https://')) throw new HttpError(502, 'BAD_RESULT', 'The try-on service returned an unexpected result.');
    // Result URLs often redirect to a storage CDN, so follow redirects, but insist the final hop is HTTPS too.
    const res = await fetchImpl(url, { redirect: 'follow' });
    const length = Number(res.headers.get('content-length') ?? 0);
    const finalUrl = res.url || url;
    if (!res.ok || !finalUrl.startsWith('https://') || length > MAX_RESULT_BYTES) {
      throw new HttpError(502, 'BAD_RESULT', 'Could not save the model shot. Please try again.');
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type || bytes.length > MAX_RESULT_BYTES) throw new HttpError(502, 'BAD_RESULT', 'Could not save the model shot. Please try again.');
    return { bytes, type };
  }

  function requireAgreement({ consent, adult }) {
    if (!consent) throw badRequest('Please agree to the photo being used to create the try-on.', 'CONSENT_REQUIRED');
    if (!adult) throw badRequest('Try-on is only available to adults (18+).', 'ADULT_REQUIRED');
  }

  return {
    /** A shopper's photo on one piece. */
    async start({ item, photo, consent, adult, device, ip, invited = false }) {
      requireAgreement({ consent, adult });
      if (!device) throw badRequest('Please reload the page and try again.', 'DEVICE_REQUIRED');
      if (item.status === 'sold') throw new HttpError(410, 'SOLD', 'This piece has been sold.');
      return launch({
        item,
        hash: sha256(Buffer.concat([Buffer.from(`${item.id}:`), Buffer.from(photo.bytes)])),
        person: async () => ({ imageId: (await clothsy.images.upload(photo.bytes, { contentType: photo.type })).id }),
        rules: shopperRules({ device, ip, shopId: item.shopId, invited }),
        job: { purpose: 'shopper', items: [item.id] },
      });
    },

    /**
     * Complete the look: put `item` on top of a finished try-on. The caller must hold the
     * capability token for that earlier try-on, so nobody can build on someone else's photo.
     */
    async layer({ baseId, baseToken, item, device, ip, invited = false }) {
      if (!tokens.verify(baseId, baseToken)) throw notFound('Try-on not found.');
      const base = await readJson(store, keys.job(baseId));
      if (!base?.resultUrl || base.purpose === 'model') throw notFound('This try-on has expired. Please start again.');
      if (!device) throw badRequest('Please reload the page and try again.', 'DEVICE_REQUIRED');
      if (item.status !== 'available') throw new HttpError(410, 'NOT_AVAILABLE', 'This piece is no longer available.');
      const baseItem = await catalog.getItem(base.itemId);
      if (!baseItem || baseItem.shopId !== item.shopId) throw badRequest('Complete the look with pieces from the same shop.', 'DIFFERENT_SHOP');
      if (base.items.includes(item.id)) throw badRequest('That piece is already in this look.', 'ALREADY_IN_LOOK');
      if (base.items.length >= MAX_LOOK_PIECES) throw badRequest(`A look can have up to ${MAX_LOOK_PIECES} pieces.`, 'LOOK_FULL');

      const items = [...base.items, item.id];
      return launch({
        item,
        hash: sha256(`layer:${base.hash}:${item.id}`),
        // Earlier results are public HTTPS URLs for 24 h; the demo client accepts its data URLs.
        person: async () => ({ url: base.resultUrl }),
        rules: shopperRules({ device, ip, shopId: item.shopId, invited }),
        job: { purpose: 'layer', items },
      });
    },

    /** Stores the seller's own photo with Clothsy (24 h). Jaribu keeps only the upload id. */
    async setModelPhoto({ shop, photo, consent, adult }) {
      requireAgreement({ consent, adult });
      const upload = await apiCall(() => clothsy.images.upload(photo.bytes, { contentType: photo.type }));
      // Keep our pointer an hour shorter than Clothsy keeps the image, so we never use an expired id.
      const expiresMs = Date.parse(upload.expiresAt);
      const ttl = Number.isFinite(expiresMs) ? Math.max(60, Math.floor((expiresMs - Date.now()) / 1000) - 3600) : imageIdSeconds;
      await writeJson(store, keys.model(shop.handle), { imageId: upload.id, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() }, ttl);
      return { ready: true, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
    },

    async modelPhotoStatus(shop) {
      const model = await readJson(store, keys.model(shop.handle));
      return model ? { ready: true, expiresAt: model.expiresAt } : { ready: false, expiresAt: null };
    },

    /** Seller's flat-lay → on-model photo, saved permanently on the listing when it finishes. */
    async modelShot({ shop, item }) {
      const model = await readJson(store, keys.model(shop.handle));
      if (!model) throw new HttpError(409, 'MODEL_PHOTO_REQUIRED', 'Add your model photo first. It is kept for 24 hours.');
      return launch({
        item,
        hash: sha256(`model:${model.imageId}:${item.id}`),
        person: async () => ({ imageId: model.imageId }),
        rules: sellerRules({ shopId: shop.handle }),
        job: { purpose: 'model', items: [item.id] },
      });
    },

    async poll(id, token) {
      if (!tokens.verify(id, token)) throw notFound('Try-on not found.');
      const job = await readJson(store, keys.job(id));
      if (!job) throw notFound('This try-on has expired. Please start again.');
      if (job.done) return job.done;

      const tryOn = await apiCall(() => clothsy.tryons.retrieve(id));
      if (tryOn.status === 'failed') {
        await refund(store, job.taken);
        await store.del(keys.job(id));
        const message = friendlyMessage(new ClothsyError(tryOn.message ?? 'failed', { code: 'TRYON_FAILED' }));
        throw new HttpError(422, 'TRYON_FAILED', message, { tip: job.purpose === 'layer' ? undefined : PHOTO_TIPS.PERSON_PHOTO_REJECTED });
      }
      if (tryOn.status !== 'success') return { status: 'pending' };

      let done;
      if (job.purpose === 'model') {
        const item = await catalog.getItem(job.itemId);
        if (!item) throw notFound('This piece is no longer listed.');
        const saved = await catalog.setModelImage(item, await downloadResult(tryOn.resultUrl));
        done = { status: 'success', resultUrl: catalog.publicItem(saved).modelImageUrl, items: job.items, saved: true, demo: clothsy.demo };
      } else {
        await writeJson(store, keys.result(job.hash), { resultUrl: tryOn.resultUrl, items: job.items, jobId: id }, cacheSeconds);
        done = { status: 'success', resultUrl: tryOn.resultUrl, items: job.items, demo: clothsy.demo };
      }
      // Remember the outcome (and the result URL, which a later "layer" builds on); repeat polls are free.
      await writeJson(store, keys.job(id), { ...job, resultUrl: tryOn.resultUrl, done }, JOB_TTL_SECONDS);
      return done;
    },
  };
}
