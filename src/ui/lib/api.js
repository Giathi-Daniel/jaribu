import { API } from './links.js';
import { readLocal, writeLocal } from './storage.js';

/** A random id per browser: lets the server rate-limit fairly when many buyers share one mobile IP. */
function deviceId() {
  let id = readLocal('jaribu.device');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id ?? '')) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    writeLocal('jaribu.device', id);
  }
  return id;
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? 'Something went wrong. Please try again.');
    this.status = status;
    this.code = body?.code;
    this.tip = body?.tip;
    this.details = body?.details;
  }
}

const ACCESS_KEY = 'jaribu.access';
export const accessCode = {
  get: () => readLocal(ACCESS_KEY),
  set: (code) => writeLocal(ACCESS_KEY, code),
  clear: () => writeLocal(ACCESS_KEY, null),
};

export async function api(path, { method = 'GET', json, form, bearer } = {}) {
  const headers = { 'x-device-id': deviceId() };
  // Only requests that change something can spend credits, so reads never carry the code.
  const code = method !== 'GET' ? accessCode.get() : null;
  if (code) headers['x-access-code'] = code;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  let body;
  if (json) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  let res;
  try {
    res = await fetch(`${API}/api/${path}`, { method, headers, body, credentials: 'omit' });
  } catch {
    throw new ApiError(0, { error: 'You seem to be offline. Check your connection and try again.' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
