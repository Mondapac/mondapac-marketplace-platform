import { countedWorthOf, givesMore, isAboveLimits, personWorthOf } from './person-worth';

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
  const limits = { one: 500n, together: 900n };

  it('is above the limit of one promotion or of all together, not at it', () => {
    expect(isAboveLimits({ worthMinor: 500n, togetherMinor: 900n }, limits)).toBe(false);
    expect(isAboveLimits({ worthMinor: 501n, togetherMinor: 501n }, limits)).toBe(true);
    expect(isAboveLimits({ worthMinor: 1n, togetherMinor: 901n }, limits)).toBe(true);
  });

  const fixed = (amount: bigint) => ({ reward: { kind: 'FIXED', amount } as const });
  const open = terms({ maxUsesPerCustomer: null, budgetMinor: null });
  it.each<[string, Parameters<typeof givesMore>[0], Parameters<typeof givesMore>[0], boolean]>([
    ['the same terms', terms(), terms(), false],
    ['a larger amount', terms(), terms(fixed(501n)), true],
    ['a smaller amount', terms(), terms(fixed(499n)), false],
    [
      'more uses of a smaller amount',
      terms(),
      terms({ ...fixed(250n), maxUsesPerCustomer: 2 }),
      true,
    ],
    ['uses without a limit', terms(), terms({ ...fixed(1n), maxUsesPerCustomer: null }), true],
    ['a larger budget where the uses bound it', terms(), terms({ budgetMinor: 200_000n }), false],
    [
      'a larger budget for smaller uses, where the budget bound it',
      terms({ maxUsesPerCustomer: 10, budgetMinor: 500n }),
      terms({ ...fixed(50n), maxUsesPerCustomer: 10, budgetMinor: 1_000n }),
      true,
    ],
    ['the end of a test', terms({ testMode: true }), terms(), true],
    ['a test', terms(), terms({ testMode: true, maxUsesPerCustomer: 9 }), false],
    ['no bound any more', terms(), open, true],
    ['never a bound', open, open, false],
  ])('a change to %s gives one buyer more: %#', (_name, before, after, more) => {
    expect(givesMore(before, after)).toBe(more);
  });

  it('counts what one buyer got already when the promotion was lowered, and never above the limit', () => {
    expect(countedWorthOf(terms(fixed(100n)), 0n, 500n)).toBe(100n);
    expect(countedWorthOf(terms(fixed(100n)), 400n, 500n)).toBe(400n);
    expect(countedWorthOf(terms(fixed(700n)), 0n, 500n)).toBe(500n);
    expect(countedWorthOf(open, 0n, 500n)).toBe(500n);
  });
});
