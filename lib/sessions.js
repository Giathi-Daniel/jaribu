import { Buffer } from 'node:buffer';
import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './security.js';

/**
 * Short-lived seller sessions as compact JWTs (RFC 7519), HS256 only.
 *
 * Defences against the classic JWT CVEs:
 *  - the header must byte-for-byte equal the one we issue, so "alg":"none",
 *    RS/HS confusion and injected "kid"/"jku" headers are all rejected
 *  - signatures compared in constant time
 *  - iss, aud, exp, nbf checked; 30 s clock skew; tokens live 15 minutes
 *  - `kv` (key version) ties a token to the current seller key, so rotating
 *    the key revokes every outstanding token at once
 *  - the signing key is derived from TOKEN_SECRET for this purpose only
 */
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const ISSUER = 'jaribu';
const AUDIENCE = 'jaribu-studio';
const SKEW_SECONDS = 30;
export const SESSION_TTL_SECONDS = 15 * 60;

export function createSessions({ secret, now = () => Date.now() }) {
  const key = createHmac('sha256', secret).update('jaribu/session/v1').digest();
  const sign = (data) => createHmac('sha256', key).update(data).digest('base64url');
  const seconds = () => Math.floor(now() / 1000);

  return {
    issue({ shop, keyVersion }) {
      const iat = seconds();
      const exp = iat + SESSION_TTL_SECONDS;
      const payload = { iss: ISSUER, aud: AUDIENCE, sub: shop, kv: keyVersion, iat, nbf: iat, exp, jti: randomBytes(9).toString('base64url') };
      const body = `${HEADER}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
      return { token: `${body}.${sign(body)}`, expiresAt: new Date(exp * 1000).toISOString() };
    },

    /** @returns {{shop:string, keyVersion:number}|null} */
    verify(token) {
      if (typeof token !== 'string' || token.length > 1024) return null;
      const parts = token.split('.');
      if (parts.length !== 3 || parts[0] !== HEADER) return null;
      if (!safeEqual(sign(`${parts[0]}.${parts[1]}`), parts[2])) return null;
      let claims;
      try {
        claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      const t = seconds();
      const valid =
        claims.iss === ISSUER &&
        claims.aud === AUDIENCE &&
        typeof claims.sub === 'string' &&
        Number.isInteger(claims.kv) &&
        Number.isInteger(claims.exp) &&
        claims.exp > t - SKEW_SECONDS &&
        (claims.nbf ?? 0) <= t + SKEW_SECONDS &&
        claims.exp - claims.iat <= SESSION_TTL_SECONDS;
      return valid ? { shop: claims.sub, keyVersion: claims.kv } : null;
    },
  };
}
