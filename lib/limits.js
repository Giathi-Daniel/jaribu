import { HttpError } from './http.js';

const HOUR = 3600;
const DAY = 86_400;

/** Window-bucketed key, so counters reset on the hour/day without a cleanup job. */
const bucketKey = (name, subject, seconds, nowMs) => `rl:${name}:${subject}:${Math.floor(nowMs / 1000 / seconds)}`;

export const perMinute = (name, subject, limit) => ({ name, subject, limit, seconds: 60 });
export const perWindow = (name, subject, limit, seconds) => ({ name, subject, limit, seconds });
export const hourly = (name, subject, limit) => ({ name, subject, limit, seconds: HOUR });
export const daily = (name, subject, limit) => ({ name, subject, limit, seconds: DAY });

/**
 * Atomically-enough consume one unit from every bucket. If any is over its limit,
 * roll back the ones already taken and refuse. Returns the keys so callers can refund.
 */
export async function consume(store, rules, { nowMs = Date.now(), message } = {}) {
  const taken = [];
  for (const rule of rules.filter((r) => r.subject)) {
    const key = bucketKey(rule.name, rule.subject, rule.seconds, nowMs);
    const count = await store.incr(key, rule.seconds);
    taken.push(key);
    if (count > rule.limit) {
      await refund(store, taken);
      throw new HttpError(429, 'LIMIT_REACHED', message?.(rule) ?? 'Limit reached. Please try again later.', { limit: rule.name });
    }
  }
  return taken;
}

export async function refund(store, keys) {
  await Promise.all(keys.map((key) => store.decr(key)));
}

export async function usage(store, rule, nowMs = Date.now()) {
  return Number((await store.get(bucketKey(rule.name, rule.subject, rule.seconds, nowMs))) ?? 0);
}
