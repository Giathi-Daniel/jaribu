import { api, ApiError } from './api.js';
import { readLocal, writeLocal } from './storage.js';

/**
 * Seller session handling in the browser.
 *  - The long-lived seller key is kept only if the seller ticks "remember on this
 *    device" (localStorage); otherwise it lives in memory for this tab.
 *  - Every API call uses the 15-minute session token, refreshed from the key
 *    shortly before it expires or once after a 401.
 */
const KEY = 'jaribu.sellerKey';
const SESSION = 'jaribu.session';
const REFRESH_MARGIN_MS = 60_000;

let memoryKey = null;

const readSession = () => {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION) ?? 'null');
  } catch {
    return null;
  }
};
const writeSession = (session) => {
  try {
    if (session) sessionStorage.setItem(SESSION, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION);
  } catch {
    /* storage blocked: the token still lives for this page view */
  }
  current = session;
};
let current = readSession();

export const sellerKey = () => memoryKey ?? readLocal(KEY);

export function rememberKey(key, persist) {
  memoryKey = key;
  writeLocal(KEY, persist ? key : null);
}

export function signOut() {
  memoryKey = null;
  writeLocal(KEY, null);
  writeSession(null);
}

export const hasSession = () => Boolean(current && Date.parse(current.expiresAt) > Date.now()) || Boolean(sellerKey());

export function acceptSession(session) {
  writeSession(session);
}

async function refresh() {
  const key = sellerKey();
  if (!key) throw new ApiError(401, { error: 'Please sign in with your seller key.', code: 'UNAUTHORIZED' });
  const { session } = await api('sessions', { method: 'POST', json: { sellerKey: key } });
  writeSession(session);
  return session;
}

async function token() {
  if (current && Date.parse(current.expiresAt) - Date.now() > REFRESH_MARGIN_MS) return current.token;
  return (await refresh()).token;
}

/** Authenticated API call with one transparent retry after a refresh. */
export async function sellerApi(path, options = {}) {
  try {
    return await api(path, { ...options, bearer: await token() });
  } catch (error) {
    if (error.status !== 401 || !sellerKey()) throw error;
    writeSession(null);
    return api(path, { ...options, bearer: await token() });
  }
}

export async function signIn(key, persist) {
  const { session, shop } = await api('sessions', { method: 'POST', json: { sellerKey: key.trim() } });
  rememberKey(key.trim(), persist);
  writeSession(session);
  return shop;
}
