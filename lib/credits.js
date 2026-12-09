import { HttpError } from './http.js';

/**
 * Credit-aware circuit breaker over `account.credits()`.
 * Public try-ons pause while the balance is at or below the reserve, so a demo
 * never fails half-way through because the account ran dry. The balance is
 * cached briefly to avoid an extra API call on every try-on.
 */
export function createCreditGuard({ clothsy, store, reserve, ttlSeconds = 60 }) {
  const KEY = 'credits:remaining';

  async function remaining({ fresh = false } = {}) {
    if (clothsy.demo || !clothsy.account?.credits) return null;
    if (!fresh) {
      const cached = await store.get(KEY);
      if (cached !== null) return Number(cached);
    }
    try {
      const credits = await clothsy.account.credits();
      await store.set(KEY, String(credits), ttlSeconds);
      return credits;
    } catch {
      return null; // never block shoppers because the balance check itself failed
    }
  }

  return {
    remaining,
    async assertAvailable() {
      const credits = await remaining();
      if (credits !== null && credits <= reserve) {
        throw new HttpError(503, 'TRYON_PAUSED', 'Try-on is taking a short break. Message the seller on WhatsApp to ask about fit.');
      }
    },
    /** Called after spending, so the next check sees a fresh balance. */
    invalidate: () => store.del(KEY),
  };
}
