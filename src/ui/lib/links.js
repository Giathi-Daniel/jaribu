/* global __BASE__, __API__ */

/**
 * Where the site and the API live, fixed at build time:
 *   BASE: path the site is served under ("/" locally, "/jaribu/" on GitHub Pages)
 *   API:  API origin ("" = same origin locally, the Worker URL in production)
 */
export const BASE = typeof __BASE__ === 'string' ? __BASE__ : '/';
export const API = typeof __API__ === 'string' ? __API__ : '';

const qs = (params) => `?${new URLSearchParams(params)}`;

/** Every in-app link goes through here, so pages work under any base path without server rewrites. */
export const href = {
  home: () => BASE,
  shop: (handle) => `${BASE}shop/${qs({ h: handle })}`,
  item: (id) => `${BASE}item/${qs({ id })}`,
  studio: () => `${BASE}studio/`,
};

/** Absolute link for sharing outside the site (bios, WhatsApp). */
export const shareUrl = (path) => new URL(path, location.origin).href;

export const param = (name) => new URLSearchParams(location.search).get(name) ?? '';
