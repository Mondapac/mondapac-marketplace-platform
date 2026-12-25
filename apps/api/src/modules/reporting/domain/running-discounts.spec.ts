import {
  bySales,
  mergeFreeDelivery,
  runningFiguresOf,
  type DiscountSales,
} from './running-discounts';

const sold = (key: string, sales: bigint, over: Partial<DiscountSales> = {}): DiscountSales => ({
  key,
  kind: 'promotion',
  orders: 6,
  unknownOrders: 0,
  sales,
  cost: 100n,
  ...over,
});
const zone = (code: string, sales: bigint, over: Partial<DiscountSales> = {}) =>
  sold(`free-shipping:${code}`, sales, { kind: 'free-shipping', ...over });

describe('mergeFreeDelivery', () => {
  it('makes one row of every zone and leaves the rest alone', () => {
    const own = sold('a', 10n);
    expect(
      mergeFreeDelivery([zone('metro', 5n, { unknownOrders: 1 }), own, zone('far', 7n)]),
    ).toEqual([
      own,
      {
        key: 'free-shipping',
        kind: 'free-shipping',
        orders: 12,
        unknownOrders: 1,
        sales: 12n,
        cost: 200n,
      },
    ]);
    expect(mergeFreeDelivery([own])).toEqual([own]);
  });
});

describe('bySales', () => {
  it('puts the largest sales first and orders a tie by key', () => {
    const rows = [sold('b', 5n), sold('c', 9n), sold('a', 5n)];
    expect(bySales(rows).map((row) => row.key)).toEqual(['c', 'a', 'b']);
  });
});

describe('runningFiguresOf', () => {
  it('shows zeros for no use, holds 1 to 4 orders back, and waits for the older uses', () => {
    const zero = { status: 'available', orders: 0, sales: 0n, salesIncomplete: false, cost: 0n };
    expect(runningFiguresOf(undefined, true)).toEqual(zero);
    expect(runningFiguresOf(sold('a', 0n, { orders: 4 }), true)).toEqual({
      status: 'not-enough-data',
      minimum: 5,
    });
    expect(runningFiguresOf(sold('a', 9n), false)).toEqual({ status: 'preparing' });
    expect(runningFiguresOf(sold('a', 9n), true)).toEqual({
      ...zero,
      orders: 6,
      sales: 9n,
      cost: 100n,
    });
  });

  it('never shows a sum with unknown orders as whole, nor unknown sales as zero', () => {
    expect(runningFiguresOf(sold('a', 9n, { unknownOrders: 2 }), true)).toMatchObject({
      sales: 9n,
      salesIncomplete: true,
    });
    expect(runningFiguresOf(sold('a', 0n, { unknownOrders: 6 }), true)).toMatchObject({
      sales: null,
      salesIncomplete: true,
    });
  });
});
