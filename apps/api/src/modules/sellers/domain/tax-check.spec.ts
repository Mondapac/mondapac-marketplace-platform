import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { compareTaxChecks, isTaxCheckOverdue, openTaxCheckOf } from './tax-check';

const NOW = Temporal.Instant.from('2026-12-27T00:00:00Z');
const id = (n: number) => `01990000-0000-7000-8000-00000000000${n}` as Id<'Seller'>;
const difference = (days: number, sinceDays = 1) => ({
  since: NOW.subtract({ hours: 24 * sinceDays }),
  deadline: NOW.add({ hours: 24 * days }),
});
const facts = {
  sellerId: id(1),
  registered: true,
  difference: null,
  negativeSince: null,
  reportedAt: null,
};

describe('an open tax check', () => {
  it('is there for a difference, with the opposite answer of the register', () => {
    expect(openTaxCheckOf(facts)).toBeNull();
    expect(openTaxCheckOf({ ...facts, difference: difference(3) })).toMatchObject({
      problem: 'differs',
      registered: true,
      registerSays: false,
      settleBy: NOW.add({ hours: 72 }),
    });
    expect(openTaxCheckOf({ ...facts, registered: null, difference: difference(3) })).toBeNull();
  });

  it('says that the number is not active before anything else', () => {
    const check = openTaxCheckOf({ ...facts, difference: difference(3), negativeSince: NOW });
    expect(check).toMatchObject({ problem: 'not-active', registerSays: null, settleBy: null });
    expect(isTaxCheckOverdue(check!, NOW)).toBe(false);
  });

  it('says that the seller reported something before it says that the answers differ', () => {
    const reported = { ...facts, reportedAt: NOW };
    expect(openTaxCheckOf(reported)).toMatchObject({
      problem: 'reported',
      registerSays: null,
      since: NOW,
      settleBy: null,
    });
    expect(openTaxCheckOf({ ...reported, registered: null })).toMatchObject({
      problem: 'reported',
      registered: null,
    });
    expect(openTaxCheckOf({ ...reported, difference: difference(3) })).toMatchObject({
      problem: 'reported',
      registerSays: false,
      settleBy: NOW.add({ hours: 72 }),
    });
    expect(openTaxCheckOf({ ...reported, negativeSince: NOW })).toMatchObject({
      problem: 'not-active',
    });
  });

  it('is overdue from its day on, and orders the work by it', () => {
    const at = (n: number, days: number, since = 1) =>
      openTaxCheckOf({ ...facts, sellerId: id(n), difference: difference(days, since) })!;
    expect(isTaxCheckOverdue(at(1, 0), NOW)).toBe(true);
    expect(isTaxCheckOverdue(at(1, 1), NOW)).toBe(false);
    const inactive = openTaxCheckOf({ ...facts, sellerId: id(5), negativeSince: NOW })!;
    const sorted = [at(1, 9), at(2, 2, 1), at(3, 2, 4), at(4, 2, 1), inactive].sort(
      compareTaxChecks,
    );
    expect(sorted.map((check) => check.sellerId)).toEqual([id(5), id(3), id(2), id(4), id(1)]);
  });
});
