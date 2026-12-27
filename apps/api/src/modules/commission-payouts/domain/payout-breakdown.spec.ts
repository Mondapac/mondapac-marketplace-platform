import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { LedgerKind } from './ledger';
import {
  matches,
  payoutOrderOf,
  sortOrders,
  totalOf,
  type BreakdownEntry,
  type PayoutOrderFilter,
} from './payout-breakdown';

// What an order gave a payout: the ledger as it stood when the amount was taken.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const T0 = Temporal.Instant.from('2026-11-02T00:00:00Z');
const hours = (n: number) => T0.add({ hours: n });
const ORDER = id<'Order'>(1);

const entry = (
  kind: LedgerKind,
  amountMinor: bigint,
  recorded = 0,
  rateBps: number | null = kind === 'commission' ? 1500 : null,
): BreakdownEntry => ({
  sellerOrderId: id<'SellerOrder'>(2),
  orderId: ORDER,
  kind,
  amountMinor,
  rateBps,
  occurredAtMs: hours(recorded).epochMilliseconds,
  recordedAtMs: hours(recorded).epochMilliseconds,
});
const take = (amount: bigint, entries: readonly BreakdownEntry[], takenAt = 10) =>
  payoutOrderOf({ sellerOrderId: id<'SellerOrder'>(2), amount }, hours(takenAt), entries);

const PAID = [entry('sale', 15000n), entry('shipping', 1000n), entry('commission', 2250n)];
/** $30 of goods refunded, $4.50 of commission returned. */
const refund = (at: number) => [
  entry('refund-sale', 3000n, at),
  entry('refund-commission', 450n, at),
];

describe('the breakdown of one order in a payout', () => {
  it('splits the net into sales, delivery and commission, with the stored rate', () => {
    expect(take(13750n, PAID)).toEqual({
      sellerOrderId: id(2),
      orderId: ORDER,
      paidAt: T0,
      net: 13750n,
      sums: {
        sales: 15000n,
        delivery: 1000n,
        commission: -2250n,
        refunds: 0n,
        other: 0n,
        net: 13750n,
      },
      rate: { minBps: 1500, maxBps: 1500 },
    });
  });

  it('counts a refund made before the payout, less the commission returned', () => {
    expect(take(11200n, [...refund(5), ...PAID]).sums).toMatchObject({
      sales: 15000n,
      refunds: -2550n,
      net: 11200n,
    });
  });

  it('leaves out a refund made after the payout', () => {
    expect(take(13750n, [...PAID, ...refund(20)]).sums).toMatchObject({ refunds: 0n, net: 13750n });
  });

  it('counts a row recorded just after the clock of the run was read', () => {
    expect(take(11200n, [...PAID, ...refund(11)]).sums).toMatchObject({ refunds: -2550n });
  });

  it('takes the newest moment before the payout when two give the same amount', () => {
    const undone = [
      ...PAID,
      entry('dispute-debit', 5000n, 3),
      entry('dispute-reinstate', 5000n, 4),
      entry('dispute-debit', 1000n, 20),
      entry('dispute-reinstate', 1000n, 21),
    ];
    const order = take(13750n, undone);
    expect(order.sums).toMatchObject({ other: 0n, net: 13750n });
  });

  it('never counts half of what was recorded at one moment', () => {
    // 15000 alone adds up only between two rows of the same moment.
    expect(take(15000n, PAID)).toMatchObject({ net: 15000n, sums: null });
  });

  it('puts disputes, cashback and tax on the commission in other', () => {
    const rows = [
      ...PAID,
      entry('cashback-seller', 100n, 1),
      entry('commission-tax', 225n, 1),
      entry('dispute-debit', 1000n, 2),
    ];
    expect(take(12425n, rows).sums).toMatchObject({ other: -1325n, commission: -2250n });
  });

  it('gives the range when the lines carry different rates', () => {
    const rows = [
      entry('sale', 20000n),
      entry('commission', 1000n, 0, 1000),
      entry('commission', 1500n, 0, 1500),
    ];
    expect(take(17500n, rows).rate).toEqual({ minBps: 1000, maxBps: 1500 });
  });

  it('keeps the net of an order the ledger cannot explain, and says so in the total', () => {
    const lost = take(99n, []);
    expect(lost).toMatchObject({ orderId: null, paidAt: null, net: 99n, sums: null });
    expect(totalOf([take(13750n, PAID), lost])).toEqual({
      sales: 15000n,
      delivery: 1000n,
      commission: -2250n,
      refunds: 0n,
      other: 0n,
      net: 13849n,
      withoutParts: 1,
    });
  });
});

describe('the list of the orders', () => {
  const at = (n: number, amount: bigint, entries: readonly BreakdownEntry[]) => ({
    ...payoutOrderOf({ sellerOrderId: id<'SellerOrder'>(n), amount }, hours(10), entries),
    orderId: id<'Order'>(n),
    paidAt: hours(n),
  });
  const plain = at(1, 13750n, PAID);
  const refunded = at(2, 11200n, [...PAID, ...refund(5)]);
  const unknown = at(3, 99n, []);
  const all = [plain, refunded, unknown];
  const none: PayoutOrderFilter = {
    view: 'all',
    id: null,
    orderId: null,
    from: null,
    to: null,
    minNet: null,
    maxNet: null,
  };
  const pick = (filter: Partial<PayoutOrderFilter>) =>
    all.filter((order) => matches(order, { ...none, ...filter }));

  it('filters by view, order, day and net', () => {
    expect(pick({})).toEqual(all);
    expect(pick({ view: 'refunded' })).toEqual([refunded]);
    expect(pick({ view: 'other' })).toEqual([]);
    expect(pick({ id: id(1) })).toEqual([plain]);
    expect(pick({ orderId: id<'Order'>(2) })).toEqual([refunded]);
    expect(pick({ from: hours(2), to: hours(3) })).toEqual([refunded]);
    expect(pick({ minNet: 99n, maxNet: 11200n })).toEqual([refunded, unknown]);
  });

  it('sorts either way and keeps an order without parts last', () => {
    expect(sortOrders(all, { key: 'paid', direction: 'desc' })).toEqual([unknown, refunded, plain]);
    expect(sortOrders(all, { key: 'net', direction: 'asc' })).toEqual([unknown, refunded, plain]);
    for (const direction of ['asc', 'desc'] as const) {
      expect(sortOrders(all, { key: 'refunds', direction })[2]).toBe(unknown);
    }
    expect(sortOrders(all, { key: 'refunds', direction: 'desc' })[0]).toBe(refunded);
  });
});
