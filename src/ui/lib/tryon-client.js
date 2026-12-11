import { api, ApiError } from './api.js';

const POLL_MS = 2000;
const MAX_POLLS = 60; // two minutes; the API usually answers in under one

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Follows a started try-on (or model shot) to completion.
 * `started` is what POST /tryons, /tryons/{id}/layers or /items/{id}/model-shot returned.
 * @returns {Promise<{url:string, demo:boolean, cached?:boolean, id?:string, token?:string, items?:string[], saved?:boolean}>}
 */
export async function followTryOn(started, { onTick } = {}) {
  let result = started;
  for (let i = 0; result.status === 'pending' && i < MAX_POLLS; i++) {
    await sleep(POLL_MS);
    onTick?.(i);
    const next = await api(`tryons/${encodeURIComponent(started.id)}?t=${encodeURIComponent(started.token)}`);
    result = { ...result, ...next };
  }
  if (result.status !== 'success') throw new ApiError(504, { error: 'This is taking longer than usual. Please try again in a moment.' });
  return {
    url: result.resultUrl,
    demo: result.demo,
    cached: result.cached,
    id: result.id ?? started.id,
    token: result.token ?? started.token,
    items: result.items,
    saved: result.saved,
  };
}
