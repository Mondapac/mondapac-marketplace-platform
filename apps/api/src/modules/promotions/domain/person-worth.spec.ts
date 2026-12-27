import { needsSecondAdmin, personWorthOf } from './person-worth';

// What one buyer can get of the platform's money from one promotion, and when it needs a second admin.

type Terms = Parameters<typeof personWorthOf>[0];
const terms = (extra: Partial<Terms> = {}): Terms => ({
  type: 'CART_CODE',
  segmentKind: null,
  funding: 'PLATFORM',
  platformSplitBps: null,
  reward: { kind: 'FIXED', amount: 500n },
  capMinor: null,
  maxPerOrderMinor: null,
  maxUsesPerCustomer: 1,
  maxTotalUses: null,
  budgetMinor: 100_000n,
  testMode: false,
  ...extra,
});
const PERCENT = { kind: 'PERCENT', bps: 1000 } as const;

describe('what a promotion can give one buyer', () => {
  it.each<[string, Partial<Terms>, bigint | null]>([
    ['a fixed amount once', {}, 500n],
    ['every use of the buyer', { maxUsesPerCustomer: 4 }, 2_000n],
    [
      'every use there is, without a limit for a customer',
      { maxUsesPerCustomer: null, maxTotalUses: 3 },
      1_500n,
    ],
    ['the whole budget, without any limit of uses', { maxUsesPerCustomer: null }, 100_000n],
    ['never more than the budget', { maxUsesPerCustomer: 4, budgetMinor: 700n }, 700n],
    ['the cap of a percentage', { reward: PERCENT, capMinor: 900n }, 900n],
    [
      'the limit of one order, when it is lower',
      { reward: PERCENT, capMinor: 900n, maxPerOrderMinor: 300n },
      300n,
    ],
    ['the budget, for a percentage without a cap', { reward: PERCENT }, 100_000n],
    [
      'the share of the platform only, rounded up',
      { funding: 'CO_FUNDED', platformSplitBps: 3_333 },
      167n,
    ],
    ['nothing of the platform, when the seller pays', { funding: 'SELLER' }, 0n],
    ['nothing in a test', { testMode: true }, 0n],
    ['nothing by a promotion that everybody gets', { type: 'CART_PERCENT' as never }, 0n],
    [
      'the same for a group made by hand',
      { type: 'CUSTOMER_GROUP', segmentKind: 'MANUAL_GROUP' },
      500n,
    ],
    [
      'nothing for a group nobody picks',
      { type: 'CUSTOMER_GROUP', segmentKind: 'RETURNING_CUSTOMER' },
      0n,
    ],
    ['no bound, without uses and budget', { maxUsesPerCustomer: null, budgetMinor: null }, null],
  ])('is %s', (_name, extra, worth) => {
    expect(personWorthOf(terms(extra))).toBe(worth);
  });
});

describe('when a second admin is needed', () => {
  const at = terms();
  const above = terms({ reward: { kind: 'FIXED', amount: 501n } });
  const more = terms({ reward: { kind: 'FIXED', amount: 502n } });

  it('is above the limit, not at it', () => {
    expect(needsSecondAdmin(null, at, 500n)).toBe(false);
    expect(needsSecondAdmin(null, above, 500n)).toBe(true);
  });
  it('is only for an edit that raises it, whatever the limit is by now', () => {
    expect(needsSecondAdmin(above, above, 500n)).toBe(false);
    expect(needsSecondAdmin(more, above, 500n)).toBe(false);
    expect(needsSecondAdmin(above, more, 500n)).toBe(true);
    expect(needsSecondAdmin(terms({ testMode: true }), above, 500n)).toBe(true);
  });
  it('is for one without any bound, unless it had none before', () => {
    const open = terms({ maxUsesPerCustomer: null, budgetMinor: null });
    expect(needsSecondAdmin(above, open, 500n)).toBe(true);
    expect(needsSecondAdmin(open, open, 500n)).toBe(false);
  });
});
