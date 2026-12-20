import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import {
  foodVerificationDueAt,
  remindedNow,
  verifiedByConfirm,
  verifiedByPublish,
  type FoodVerificationState,
} from './food-verification';

const T0 = Temporal.Instant.from('2026-12-20T00:00:00Z');
const A = `sha256:${'a'.repeat(64)}`;
const B = `sha256:${'b'.repeat(64)}`;
const base = { marketId: 'AU' as MarketId, productId: 'p1' as Id<'Product'> };

describe.each(['AU', 'ZZ'])('food facts verification in %s', (marketId) => {
  const input = { ...base, marketId: marketId as MarketId };

  it('verifies changed facts at publish, keeps the date of the same facts', () => {
    const first = verifiedByPublish(null, { ...input, factsHash: A, now: T0 });
    expect(first).toMatchObject({ factsHash: A, verifiedAt: T0, source: 'publish', version: 1 });
    const later = T0.add({ hours: 48 });
    expect(verifiedByPublish(first, { ...input, factsHash: A, now: later })).toBeNull();
    const reminded: FoodVerificationState = { ...first!, remindedAt: later };
    expect(verifiedByPublish(reminded, { ...input, factsHash: B, now: later })).toEqual({
      ...input,
      factsHash: B,
      verifiedAt: later,
      source: 'publish',
      accountId: null,
      remindedAt: null,
      version: 2,
    });
  });

  it('a confirmation sets the date and the account, and clears the reminder', () => {
    const first = verifiedByPublish(null, { ...input, factsHash: A, now: T0 })!;
    const at = T0.add({ hours: 24 * 366 });
    expect(
      verifiedByConfirm(
        { ...first, remindedAt: at },
        { ...input, factsHash: A, accountId: 'acc' as Id<'Account'>, now: at },
      ),
    ).toMatchObject({
      verifiedAt: at,
      source: 'confirm',
      accountId: 'acc',
      remindedAt: null,
      version: 2,
    });
  });

  it('is due one year (365 days) after the verification', () => {
    expect(foodVerificationDueAt(T0).toString()).toBe('2027-12-20T00:00:00Z');
  });

  it('refuses a malformed fingerprint', () => {
    expect(() => verifiedByPublish(null, { ...input, factsHash: 'x', now: T0 })).toThrow();
  });

  it('marks the yearly reminder once, only when due', () => {
    const first = verifiedByPublish(null, { ...input, factsHash: A, now: T0 })!;
    const due = foodVerificationDueAt(T0);
    expect(() => remindedNow(first, due.subtract({ seconds: 1 }))).toThrow('not due yet');
    const reminded = remindedNow(first, due);
    expect(reminded).toEqual({ ...first, remindedAt: due, version: 2 });
    expect(() => remindedNow(reminded, due.add({ hours: 1 }))).toThrow('reminded already');
  });
});
