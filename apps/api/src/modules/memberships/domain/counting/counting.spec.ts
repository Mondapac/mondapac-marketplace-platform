import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  compareCounted,
  countedOrderOf,
  type CountedOrder,
  type DeliveredPurchase,
  type RefundCause,
} from './counted-order';
import { countingWindow, purchaseTotals, type CountingWindow } from './purchase-totals';

const T0 = Temporal.Instant.from('2027-03-01T00:00:00Z');
const at = (hours: number) => T0.add({ hours });
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const purchase = (
  paidGoods: bigint,
  refunds: readonly [bigint, RefundCause, number][] = [],
  over: Partial<DeliveredPurchase> = {},
): DeliveredPurchase => ({
  orderId: id<'Order'>(1),
  sellerOrderId: id<'SellerOrder'>(2),
  accountId: id<'Account'>(3),
  deliveredAt: T0,
  currency: 'AUD',
  paidGoods,
  refunds: refunds.map(([amount, cause, hours]) => ({ amount, cause, requestedAt: at(hours) })),
  ...over,
});

describe('the counted row of a delivered seller order', () => {
  it('adds up the refunds and keeps the fault part for the level', () => {
    expect(
      countedOrderOf(
        purchase(5000n, [
          [1000n, 'other', 5],
          [700n, 'fault', 6],
        ]),
      ),
    ).toMatchObject({ paidGoods: 5000n, refundedGoods: 1700n, refundKeptForLevel: 700n });
  });

  it('keeps nothing for a refund asked before the delivery, and keeps one asked at it', () => {
    expect(countedOrderOf(purchase(5000n, [[700n, 'fault', -1]])).refundKeptForLevel).toBe(0n);
    expect(countedOrderOf(purchase(5000n, [[700n, 'fault', 0]])).refundKeptForLevel).toBe(700n);
  });

  it('never refunds more than was paid', () => {
    expect(countedOrderOf(purchase(1000n, [[1500n, 'fault', 1]]))).toMatchObject({
      refundedGoods: 1000n,
      refundKeptForLevel: 1000n,
    });
  });

  it('is behind when refunds are missing, and a mismatch when the orders can never say it', () => {
    const fresh = countedOrderOf(purchase(5000n, [[700n, 'fault', 1]]));
    expect(compareCounted(fresh, fresh)).toBe('same');
    expect(compareCounted(countedOrderOf(purchase(5000n)), fresh)).toBe('behind');
    expect(compareCounted(fresh, countedOrderOf(purchase(5000n)))).toBe('mismatch');
    const changed: Partial<CountedOrder>[] = [
      { paidGoods: 5001n },
      { accountId: id<'Account'>(9) },
      { orderId: id<'Order'>(9) },
      { currency: 'JPY' },
      { deliveredAt: at(1) },
    ];
    for (const change of changed) {
      expect(compareCounted({ ...fresh, ...change }, fresh)).toBe('mismatch');
    }
  });
});

describe('the counting window', () => {
  it.each(['Australia/Brisbane', 'Europe/London', 'Pacific/Auckland'])(
    'counts a purchase on day 90 and not on day 91, by the calendar of %s',
    (zone) => {
      const start = (date: string) =>
        Temporal.PlainDate.from(date).toZonedDateTime(zone).toInstant();
      // The purchase day is day 1; 31 March 2027 is day 90 of 1 January.
      const lastDay = start('2027-04-01').subtract({ milliseconds: 1 });
      expect(countingWindow(lastDay, 90, zone)).toEqual({
        since: start('2027-01-01'),
        until: lastDay,
      });
      expect(countingWindow(start('2027-04-01'), 90, zone).since).toEqual(start('2027-01-02'));
    },
  );

  it('starts one day window at the local midnight and refuses less than a day', () => {
    const now = Temporal.Instant.from('2027-03-01T15:30:00Z'); // 2 March, 01:30 in Brisbane
    expect(countingWindow(now, 1, 'Australia/Brisbane').since.toString()).toBe(
      '2027-03-01T14:00:00Z',
    );
    expect(() => countingWindow(now, 0, 'Australia/Brisbane')).toThrow(RangeError);
  });
});

describe("a buyer's totals in a window", () => {
  const window: CountingWindow = { since: at(0), until: at(100) };
  const minimum = money(3000n, 'AUD');
  let n = 0x100;
  const row = (
    order: number,
    hours: number,
    paidGoods: bigint,
    refundedGoods = 0n,
    refundKeptForLevel = 0n,
    currency = 'AUD',
  ): CountedOrder => ({
    orderId: id<'Order'>(order),
    sellerOrderId: id<'SellerOrder'>((n += 1)),
    accountId: id<'Account'>(3),
    deliveredAt: at(hours),
    currency,
    paidGoods,
    refundedGoods,
    refundKeptForLevel,
  });
  const totals = (...rows: CountedOrder[]) => purchaseTotals(rows, window, minimum);

  it('counts an order once when its sellers together reach the minimum', () => {
    expect(totals(row(1, 1, 2000n)).earned).toEqual({ spend: 2000n, orders: 0 });
    expect(totals(row(1, 5, 1000n), row(1, 1, 2000n)).earned).toEqual({ spend: 3000n, orders: 1 });
    expect(totals(row(1, 1, 4000n), row(1, 2, 4000n)).earned).toEqual({ spend: 8000n, orders: 1 });
    // Two orders below the minimum never add up to one.
    expect(totals(row(1, 1, 2000n), row(2, 2, 2000n)).earned).toEqual({ spend: 4000n, orders: 0 });
  });

  it('takes the start of the window in and its end out', () => {
    expect(totals(row(1, 0, 3000n)).earned.orders).toBe(1);
    expect(totals(row(1, 100, 3000n)).earned).toEqual({ spend: 0n, orders: 0 });
    expect(totals(row(1, -1, 3000n)).earned).toEqual({ spend: 0n, orders: 0 });
  });

  it('does not count an order again that reached the minimum before the window', () => {
    expect(totals(row(1, -1, 3000n), row(1, 1, 500n)).earned).toEqual({ spend: 500n, orders: 0 });
    // Its first part was too small: the later part completes it inside the window.
    expect(totals(row(1, -1, 2000n), row(1, 1, 1000n)).earned).toEqual({
      spend: 1000n,
      orders: 1,
    });
  });

  it('lowers by a refund, and leaves a fault refund in for the level already held', () => {
    expect(totals(row(1, 1, 5000n, 2500n))).toEqual({
      earned: { spend: 2500n, orders: 0 },
      holding: { spend: 2500n, orders: 0 },
    });
    expect(totals(row(1, 1, 5000n, 2500n, 2000n))).toEqual({
      earned: { spend: 2500n, orders: 0 },
      holding: { spend: 4500n, orders: 1 },
    });
    // Refunded in full for a fault.
    expect(totals(row(1, 1, 5000n, 5000n, 5000n))).toEqual({
      earned: { spend: 0n, orders: 0 },
      holding: { spend: 5000n, orders: 1 },
    });
  });

  it('leaves another currency out, and never counts an empty order when the minimum is zero', () => {
    expect(totals(row(1, 1, 5000n, 0n, 0n, 'JPY')).earned).toEqual({ spend: 0n, orders: 0 });
    expect(
      purchaseTotals([row(1, 1, 500n, 500n), row(2, 1, 1n)], window, money(0n, 'AUD')).earned,
    ).toEqual({ spend: 1n, orders: 1 });
  });
});
