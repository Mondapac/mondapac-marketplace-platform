import {
  countedWorthOf,
  givesMore,
  isAboveLimits,
  mayGiveMore,
  personTotalOf,
  personWorthOf,
} from './person-worth';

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
    // It cannot aim at a hand-made group, so what it gave (credits, not uses) is never weighed.
    ['nothing by a cashback', { type: 'CASHBACK', reward: PERCENT, capMinor: 900n }, 0n],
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
    ['uses without a limit', terms(), terms({ ...fixed(1n), maxUsesPerCustomer: null }), true],
    ['a larger budget where the uses bound it', terms(), terms({ budgetMinor: 200_000n }), false],
    ['the end of a test', terms({ testMode: true }), terms(), true],
    ['a test', terms(), terms({ testMode: true, maxUsesPerCustomer: 9 }), false],
    ['no bound any more', terms(), open, true],
    ['never a bound', open, open, false],
  ])('a change to %s gives one buyer more: %#', (_name, before, after, more) => {
    expect(givesMore(before, after, [])).toBe(more);
    // What may give more is only a first look: it never misses one that does.
    if (more) expect(mayGiveMore(before, after)).toBe(true);
  });

  describe('for a buyer who used it already', () => {
    const buyer = { receivedMinor: 500n, uses: 1 };
    const small = (budgetMinor: bigint) =>
      terms({ ...fixed(50n), maxUsesPerCustomer: 10, budgetMinor });

    it('adds the uses that are left at the new value, within the budget', () => {
      expect(personTotalOf(small(500n), [buyer])).toBe(500n);
      expect(personTotalOf(small(700n), [buyer])).toBe(700n);
      expect(personTotalOf(small(100_000n), [buyer])).toBe(950n);
      expect(personTotalOf(small(100_000n), [{ receivedMinor: 500n, uses: 10 }])).toBe(500n);
      expect(personTotalOf(terms({ maxUsesPerCustomer: null }), [buyer])).toBe(100_000n);
      // Nobody got more than a new buyer could.
      expect(personTotalOf(terms(), [{ receivedMinor: 10n, uses: 1 }])).toBe(500n);
    });

    it('sees an offer for everybody that becomes one for a group made by hand', () => {
      const group = (segmentKind: 'RETURNING_CUSTOMER' | 'MANUAL_GROUP') =>
        terms({ type: 'CUSTOMER_GROUP', segmentKind, maxUsesPerCustomer: null });
      const everybody = group('RETURNING_CUSTOMER');
      expect(personTotalOf(everybody, [buyer])).toBe(0n);
      expect(givesMore(everybody, group('MANUAL_GROUP'), [buyer])).toBe(true);
    });

    it('sees more uses of a smaller amount', () => {
      const halves = terms({ ...fixed(250n), maxUsesPerCustomer: 2 });
      expect(givesMore(terms(), halves, [])).toBe(false);
      expect(mayGiveMore(terms(), halves)).toBe(true);
      expect(givesMore(terms(), halves, [buyer])).toBe(true);
    });

    it('sees a larger budget that lets them go on, also when the amount was lowered before', () => {
      const first = terms({ maxUsesPerCustomer: 10, budgetMinor: 500n });
      expect(givesMore(first, small(500n), [buyer])).toBe(false);
      expect(givesMore(small(500n), small(1_000n), [])).toBe(false);
      expect(givesMore(small(500n), small(1_000n), [buyer])).toBe(true);
      expect(givesMore(first, small(1_000n), [buyer])).toBe(true);
      // All uses are gone, so a larger budget is for others.
      expect(givesMore(terms(), terms({ budgetMinor: 200_000n }), [buyer])).toBe(false);
    });
  });

  it('counts what one buyer got already when the promotion was lowered, and never above the limit', () => {
    const buyer = { receivedMinor: 400n, uses: 1 };
    expect(countedWorthOf(terms(fixed(100n)), [], 500n)).toBe(100n);
    expect(countedWorthOf(terms(fixed(100n)), [buyer], 500n)).toBe(400n);
    // And the uses that are left.
    const more = terms({ ...fixed(20n), maxUsesPerCustomer: 3 });
    expect(countedWorthOf(more, [buyer], 500n)).toBe(440n);
    expect(countedWorthOf(terms(fixed(700n)), [], 500n)).toBe(500n);
    expect(countedWorthOf(open, [], 500n)).toBe(500n);
  });
});
