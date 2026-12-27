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

  const group = (segmentGroupId: string, extra: Partial<Terms> = {}) => ({
    ...terms({ type: 'CUSTOMER_GROUP', segmentKind: 'MANUAL_GROUP', ...extra }),
    segmentGroupId,
  });
  const plain = (extra: Partial<Terms> = {}) => ({ ...terms(extra), segmentGroupId: null });
  const fixed = (amount: bigint) => ({ reward: { kind: 'FIXED', amount } as const });
  const open = plain({ maxUsesPerCustomer: null, budgetMinor: null });
  it.each<[string, Parameters<typeof givesMore>[0], Parameters<typeof givesMore>[0], boolean]>([
    ['the same terms', plain(), plain(), false],
    ['a larger amount', plain(), plain(fixed(501n)), true],
    ['a smaller amount', plain(), plain(fixed(499n)), false],
    [
      'more uses of a smaller amount',
      plain(),
      plain({ ...fixed(250n), maxUsesPerCustomer: 2 }),
      true,
    ],
    ['uses without a limit', plain(), plain({ ...fixed(1n), maxUsesPerCustomer: null }), true],
    ['the end of a test', plain({ testMode: true }), plain(), true],
    ['a test', plain(), plain({ testMode: true, maxUsesPerCustomer: 9 }), false],
    ['no bound any more', plain(), open, true],
    ['never a bound', open, open, false],
    ['another group', group('a'), group('b'), true],
    ['the same group', group('a'), group('a'), false],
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
