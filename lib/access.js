import { safeEqual, sha256 } from './security.js';

const LABEL = /^[a-z0-9-]{1,20}$/;
const MIN_CODE_LENGTH = 12;

/**
 * Access codes gate live AI generation while credits are scarce (pilot, judging).
 *
 * ACCESS_CODES="judges:<code>,pilot:<code>". Left empty, generation is open to
 * everyone, which suits local development and demo mode. Codes are kept only as
 * SHA-256 hashes and compared in constant time; the label names who used a credit.
 *
 * @param {string} spec
 * @returns {{enabled: boolean, labels: string[], check: (code: string) => string|null}}
 */
export function createAccess(spec = '') {
  const entries = spec
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const cut = pair.indexOf(':');
      const label = pair.slice(0, cut).trim();
      const code = pair.slice(cut + 1).trim();
      if (cut < 1 || !LABEL.test(label)) throw new Error('ACCESS_CODES: each entry is label:code, label in a-z, 0-9 and -');
      if (code.length < MIN_CODE_LENGTH) throw new Error(`ACCESS_CODES: the code for "${label}" must be at least ${MIN_CODE_LENGTH} characters`);
      return { label, hash: sha256(code) };
    });

  return {
    enabled: entries.length > 0,
    labels: entries.map((e) => e.label),
    check(code) {
      if (typeof code !== 'string' || code.length < MIN_CODE_LENGTH || code.length > 128) return null;
      const hash = sha256(code);
      // Compare against every entry so timing doesn't reveal which one matched.
      let match = null;
      for (const entry of entries) if (safeEqual(hash, entry.hash) && !match) match = entry.label;
      return match;
    },
  };
}
