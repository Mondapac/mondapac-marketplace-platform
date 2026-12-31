import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  approve,
  approveSplit,
  blockReasonOfRefusal,
  BLOCK_REASONS,
  canTransition,
  COUNTED_STATES,
  FREEING_STATES,
  isAboveLimit,
  isFinal,
  isLive,
  LIVE_STATES,
  moveTo,
  openPayout,
  owesInvoice,
  openSplit,
  PAYOUT_STATES,
  splitItems,
  type NewPayout,
  type PayoutState,
} from './payout';

const NOW = Temporal.Instant.from('2026-10-27T00:00:00Z');
const PAYOUT = '01990000-0000-7000-8000-000000000001' as Id<'Payout'>;
const SELLER = '01990000-0000-7000-8000-0000000000a1' as Id<'Seller'>;
const ADMIN = '01990000-0000-7000-8000-0000000000b1' as Id<'Account'>;
const order = (n: number) => `01990000-0000-7000-8000-00000000010${n}` as Id<'SellerOrder'>;

const base: NewPayout = {
  id: PAYOUT,
  sellerId: SELLER,
  currency: 'AUD',
  items: [
    { sellerOrderId: order(1), amount: 4000n },
    { sellerOrderId: order(2), amount: 3000n },
  ],
  netted: 0n,
  approvalMode: 'AUTO',
  firstPayout: false,
  minimum: 5000n,
  slotAt: NOW,
  now: NOW,
};

describe('openPayout', () => {
  it('instructs an AUTO payout of a seller who has been paid before, in the same unit', () => {
    const payout = openPayout(base);
    expect(payout).toMatchObject({
      state: 'instructing',
      gross: 7000n,
      netted: 0n,
      transfer: 7000n,
      approvalMode: 'AUTO',
      approvalReason: null,
      instructingAt: NOW,
      version: 1,
    });
  });

  it("makes a seller's first payout wait for an admin, whatever the terms", () => {
    const payout = openPayout({ ...base, firstPayout: true });
    expect(payout).toMatchObject({
      state: 'awaiting-approval',
      approvalMode: 'MANUAL',
      approvalReason: 'first-payout',
      instructingAt: null,
    });
  });

  it('makes a MANUAL seller wait, with the terms as the reason', () => {
    expect(openPayout({ ...base, approvalMode: 'MANUAL' })).toMatchObject({
      state: 'awaiting-approval',
      approvalReason: 'terms',
    });
  });

  it('settles by netting when the receivable takes everything, with no approval at all', () => {
    const payout = openPayout({
      ...base,
      netted: 7000n,
      firstPayout: true,
      approvalMode: 'MANUAL',
    });
    expect(payout).toMatchObject({
      state: 'settled-by-netting',
      transfer: 0n,
      netted: 7000n,
      approvalMode: 'AUTO',
      approvalReason: null,
    });
  });

  it('takes the netted part off the transfer', () => {
    expect(openPayout({ ...base, netted: 2500n })).toMatchObject({
      gross: 7000n,
      netted: 2500n,
      transfer: 4500n,
    });
  });

  it('adds what the platform owes the seller, also without a seller order', () => {
    expect(openPayout({ ...base, netted: -500n })).toMatchObject({ gross: 7000n, transfer: 7500n });
    const alone = openPayout({ ...base, items: [], netted: -500n });
    expect(alone).toMatchObject({ gross: 0n, netted: -500n, transfer: 500n, state: 'instructing' });
    expect(owesInvoice({ ...alone, state: 'paid' })).toBe(false);
    expect(owesInvoice({ ...openPayout(base), state: 'paid' })).toBe(true);
  });

  it('refuses amounts that do not add up', () => {
    expect(() => openPayout({ ...base, netted: 7001n })).toThrow(RangeError);
    expect(() => openPayout({ ...base, items: [], netted: 0n })).toThrow(RangeError);
    expect(() => openPayout({ ...base, items: [], netted: 1n })).toThrow(RangeError);
    expect(() => openPayout({ ...base, items: [{ sellerOrderId: order(1), amount: 0n }] })).toThrow(
      RangeError,
    );
  });
});

describe('approve', () => {
  const waiting = openPayout({ ...base, firstPayout: true });

  it('binds the amount the admin saw', () => {
    const approved = approve(waiting, 7000n, ADMIN, NOW.add({ hours: 1 }));
    expect(approved.ok && approved.value).toMatchObject({
      state: 'approved',
      approval: { approvedBy: ADMIN, approvedTransfer: 7000n },
      version: 2,
    });
  });

  it('refuses another amount: 5,999 for 6,000 and any change since the admin looked', () => {
    const six = openPayout({
      ...base,
      items: [{ sellerOrderId: order(1), amount: 6000n }],
      firstPayout: true,
    });
    const refused = approve(six, 5999n, ADMIN, NOW);
    expect(!refused.ok && refused.error.code).toBe('commission-payouts.payout.amount-changed');
    expect(approve(waiting, 7001n, ADMIN, NOW).ok).toBe(false);
  });

  it('only approves a payout that waits', () => {
    const approved = approve(waiting, 7000n, ADMIN, NOW);
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    const again = approve(approved.value, 7000n, ADMIN, NOW);
    expect(!again.ok && again.error.code).toBe('commission-payouts.payout.not-awaiting-approval');
    expect(approve(openPayout(base), 7000n, ADMIN, NOW).ok).toBe(false);
  });
});

describe('the state machine (design 3.6)', () => {
  const ALLOWED: readonly [PayoutState, PayoutState][] = [
    ['pending', 'instructing'],
    ['pending', 'voided'],
    ['awaiting-approval', 'approved'],
    ['awaiting-approval', 'voided'],
    ['queued', 'approved'],
    ['queued', 'voided'],
    ['approved', 'instructing'],
    ['approved', 'voided'],
    ['instructing', 'instructed'],
    ['instructing', 'not-sent'],
    ['instructed', 'paid'],
    ['instructed', 'failed'],
  ];

  it('allows exactly the transitions of the design and no other', () => {
    for (const from of PAYOUT_STATES) {
      for (const to of PAYOUT_STATES) {
        const expected = ALLOWED.some(([a, b]) => a === from && b === to);
        expect([from, to, canTransition(from, to)]).toEqual([from, to, expected]);
      }
    }
  });

  it('has five final states, and four live ones that match the unique index', () => {
    expect(PAYOUT_STATES.filter(isFinal).sort()).toEqual(
      ['failed', 'not-sent', 'paid', 'settled-by-netting', 'voided'].sort(),
    );
    expect(LIVE_STATES).toEqual(['pending', 'awaiting-approval', 'approved', 'instructing']);
    expect(PAYOUT_STATES.filter(isLive)).toEqual([...LIVE_STATES]);
  });

  it('frees the seller orders of a payout that did not pay, and only of those', () => {
    expect([...FREEING_STATES].sort()).toEqual(['failed', 'not-sent', 'voided']);
    expect(COUNTED_STATES.filter((state) => FREEING_STATES.includes(state))).toEqual([]);
  });

  it('moves with the version and refuses a move the machine does not have', () => {
    const instructing = openPayout(base);
    const instructed = moveTo(instructing, 'instructed', NOW.add({ minutes: 1 }), {
      transferExecutionId: '01990000-0000-7000-8000-0000000000c1',
    });
    expect(instructed).toMatchObject({ state: 'instructed', version: 2 });
    expect(() => moveTo(instructed, 'instructing', NOW)).toThrow(RangeError);
    expect(() => moveTo(openPayout(base), 'paid', NOW)).toThrow(RangeError);
  });
});

describe('more money than one transfer may carry', () => {
  const LIMIT = 5000n;
  const amounts = (values: readonly bigint[], netted = 0n, limit = LIMIT) =>
    splitItems(
      values.map((amount, i) => ({ sellerOrderId: order(i + 1), amount })),
      netted,
      limit,
    ).map((part) => ({ items: part.items.map((item) => item.amount), netted: part.netted }));

  it.each([
    ['fills each part in the order given', [3000n, 2000n, 2000n], 0n, [[3000n, 2000n], [2000n]]],
    [
      'starts a new part rather than going over',
      [3000n, 2001n, 2000n],
      0n,
      [[3000n], [2001n, 2000n]],
    ],
    [
      'keeps an order above the limit whole, in a part of its own',
      [1000n, 9000n, 1000n],
      0n,
      [[1000n], [9000n], [1000n]],
    ],
    [
      'takes what is owed from the first part',
      [4000n, 2000n, 4000n],
      1000n,
      [[4000n, 2000n], [4000n]],
    ],
    [
      'puts a second order beside a first one that the debt takes whole',
      [1000n, 4000n, 4000n],
      3000n,
      [[1000n, 4000n], [4000n]],
    ],
    ['is one part when one order alone is above the limit', [9000n], 0n, [[9000n]]],
  ] as const)('%s', (_name, items, netted, expected) => {
    const parts = amounts(items, netted);
    expect(parts.map((part) => part.items)).toEqual(expected);
    expect(parts.map((part) => part.netted)).toEqual([netted, ...expected.slice(1).map(() => 0n)]);
  });

  it('gives back first, cut at the limit, and only then takes orders', () => {
    expect(amounts([4000n, 4000n], -11000n)).toEqual([
      { items: [], netted: -5000n },
      { items: [], netted: -5000n },
      { items: [4000n], netted: -1000n },
      { items: [4000n], netted: 0n },
    ]);
    expect(amounts([], -10000n)).toEqual([
      { items: [], netted: -5000n },
      { items: [], netted: -5000n },
    ]);
  });

  it('refuses a payout that transfers nothing', () => {
    expect(() => amounts([1000n], 1000n)).toThrow(RangeError);
  });

  let n: number;
  const split = (values: readonly bigint[], more: Partial<NewPayout> = {}) => {
    n = 0x10;
    const { id, ...plan } = base;
    void id;
    return openSplit({
      ...plan,
      items: values.map((amount, i) => ({ sellerOrderId: order(i + 1), amount })),
      ...more,
      splitId: '01990000-0000-7000-8000-0000000000d1' as Id<'PayoutSplit'>,
      limit: LIMIT,
      nextId: () => `01990000-0000-7000-8000-0000000000${(n += 1)}` as Id<'Payout'>,
    });
  };
  const parts = (values: readonly bigint[]) => split(values).map((part) => part.payout);

  it('makes the first part wait for an admin, whatever the terms, and queues the others', () => {
    const made = parts([4000n, 4000n, 4000n]);
    expect(made.map((part) => part.state)).toEqual(['awaiting-approval', 'queued', 'queued']);
    for (const [index, part] of made.entries()) {
      expect(part).toMatchObject({
        approvalMode: 'MANUAL',
        approvalReason: 'above-limit',
        split: { partNo: index + 1, partCount: 3, total: 12000n, limit: LIMIT },
        aboveLimitReason: null,
      });
      expect(isLive(part.state)).toBe(index === 0);
    }
    expect(split([4000n, 4000n], { firstPayout: true })[0]!.payout.approvalReason).toBe(
      'first-payout',
    );
    expect(() => split([3000n, 2000n])).toThrow(RangeError);
  });

  it('writes one approval of the total on every part, and starts the first only', () => {
    const made = parts([4000n, 4000n]);
    const approved = approveSplit(made, 8000n, null, ADMIN, NOW);
    if (!approved.ok) throw new Error(approved.error.code);
    expect(approved.value.map((part) => part.state)).toEqual(['approved', 'queued']);
    expect(approved.value.map((part) => part.approval?.approvedTransfer)).toEqual([4000n, 4000n]);
    expect(approveSplit(approved.value, 8000n, null, ADMIN, NOW)).toMatchObject({ ok: false });
  });

  it.each([
    ['the amount of the first part', 4000n, 'amount-changed'],
    ['more than the total', 8001n, 'amount-changed'],
  ] as const)('refuses an approval that echoes %s', (_name, echoed, code) => {
    expect(approveSplit(parts([4000n, 4000n]), echoed, null, ADMIN, NOW)).toEqual({
      ok: false,
      error: { code: `commission-payouts.payout.${code}` },
    });
  });

  it('refuses an approval without every part', () => {
    const made = parts([4000n, 4000n]);
    for (const some of [[], [made[0]!], [made[1]!]]) {
      expect(approveSplit(some, 8000n, null, ADMIN, NOW)).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.not-awaiting-approval' },
      });
    }
  });

  it('asks why when a part is above the limit, and writes the reason on that part only', () => {
    const made = parts([2000n, 9000n]);
    expect(made.map(isAboveLimit)).toEqual([false, true]);
    expect(approveSplit(made, 11000n, null, ADMIN, NOW)).toEqual({
      ok: false,
      error: { code: 'commission-payouts.payout.above-limit-reason-required' },
    });
    const approved = approveSplit(made, 11000n, 'buyer-confirmed', ADMIN, NOW);
    expect(approved.ok && approved.value.map((part) => part.aboveLimitReason)).toEqual([
      null,
      'buyer-confirmed',
    ]);
  });
});

describe('what a seller is told', () => {
  it('keeps the closed list of reasons', () => {
    expect([...BLOCK_REASONS]).toEqual([
      'below-minimum',
      'awaiting-approval',
      'account-not-ready',
      'cooling-off',
      'payouts-paused',
      'account-under-review',
      'zone-missing',
      'second-factor-required',
      'business-id-recheck',
      'payouts-not-open',
    ]);
  });

  it('names a refusal about the payout account, our check above the limit, and else a pause', () => {
    expect(blockReasonOfRefusal('payments.transfer.account-not-ready')).toBe('account-not-ready');
    expect(blockReasonOfRefusal('payments.transfer.cooling-off')).toBe('cooling-off');
    expect(blockReasonOfRefusal('payments.transfer.amount-out-of-range')).toBe('awaiting-approval');
    expect(blockReasonOfRefusal('payments.transfer.account-under-review')).toBe(
      'account-under-review',
    );
    for (const code of [
      'payments.transfer.insufficient-platform-balance',
      'payments.transfer.provider-refused',
    ]) {
      expect(blockReasonOfRefusal(code)).toBe('payouts-paused');
    }
  });
});
