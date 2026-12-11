import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { createSessions, SESSION_TTL_SECONDS } from '../lib/sessions.js';
import { createTryOnTokens } from '../lib/security.js';
import { validate } from '../lib/gateway/schema.js';

describe('seller sessions (JWT)', () => {
  let t = Date.UTC(2026, 11, 10);
  const sessions = createSessions({ secret: 's3cret', now: () => t });

  it('round-trips a valid token', () => {
    const { token } = sessions.issue({ shop: 'kona-thrift', keyVersion: 2 });
    assert.deepEqual(sessions.verify(token), { shop: 'kona-thrift', keyVersion: 2 });
  });

  it('expires after 15 minutes (plus 30 s skew)', () => {
    const { token } = sessions.issue({ shop: 'a-shop', keyVersion: 1 });
    t += (SESSION_TTL_SECONDS + 29) * 1000;
    assert.ok(sessions.verify(token));
    t += 2000;
    assert.equal(sessions.verify(token), null);
  });

  it('rejects tokens signed with another secret', () => {
    const other = createSessions({ secret: 'other', now: () => t });
    assert.equal(sessions.verify(other.issue({ shop: 'a-shop', keyVersion: 1 }).token), null);
  });

  it('rejects algorithm confusion even with a valid HMAC over a different header', () => {
    const { token } = sessions.issue({ shop: 'a-shop', keyVersion: 1 });
    const [, payload] = token.split('.');
    const header = Buffer.from('{"alg":"HS512","typ":"JWT"}').toString('base64url');
    const key = createHmac('sha256', 's3cret').update('jaribu/session/v1').digest();
    const sig = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
    assert.equal(sessions.verify(`${header}.${payload}.${sig}`), null);
  });

  it('rejects oversized and malformed input without throwing', () => {
    for (const token of [undefined, null, 42, '', 'a.b', 'a.b.c', `${'x'.repeat(2000)}`]) assert.equal(sessions.verify(token), null);
  });
});

describe('try-on capability tokens', () => {
  it('verifies, then expires', () => {
    const now = Date.UTC(2026, 11, 10);
    const tokens = createTryOnTokens('secret');
    const token = tokens.sign('tryon_1', 60, now);
    assert.equal(tokens.verify('tryon_1', token, now + 59_000), true);
    assert.equal(tokens.verify('tryon_1', token, now + 61_000), false);
    assert.equal(tokens.verify('tryon_2', token, now), false);
    assert.equal(createTryOnTokens('other').verify('tryon_1', token, now), false);
  });
});

describe('schema validator', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['n'],
    properties: { n: { type: 'integer', minimum: 1 }, b: { type: 'boolean' }, s: { type: 'string', maxLength: 3 } },
  };

  it('coerces form strings only when asked', () => {
    assert.deepEqual(validate(schema, { n: '4', b: 'true' }, { coerce: true }), { value: { n: 4, b: true }, errors: [] });
    assert.equal(validate(schema, { n: '4' }).errors[0].message, 'must be a number');
  });

  it('reports every problem at once', () => {
    const { errors } = validate(schema, { n: 0, s: 'long', extra: 1 });
    assert.deepEqual(errors.map((e) => e.path).sort(), ['extra', 'n', 's']);
  });

  it('rejects non-objects and prototype tricks', () => {
    assert.equal(validate(schema, []).errors.length, 1);
    assert.equal(validate(schema, JSON.parse('{"n":1,"__proto__":{"admin":true}}')).errors[0].message, 'unknown field "__proto__"');
  });
});
