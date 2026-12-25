import type { Id } from '@mondapac/shared-kernel';
import { keptPoints, pointsOfOrder, type PaidPart } from './order-points';

const part = (key: string, goods: bigint, delivery = 0n, credit = 0n): PaidPart => ({
  sellerOrderId: key as Id<'SellerOrder'>,
  goods,
  total: goods + delivery,
  credit,
});
const total = (points: ReadonlyMap<string, bigint>) =>
  [...points.values()].reduce((sum, value) => sum + value, 0n);
const of = (parts: readonly PaidPart[], rate: number, minor = 100n) =>
  Object.fromEntries(pointsOfOrder(parts, rate, minor));

describe('the points of an order', () => {
  // The table of the marketing plan, section 10; rounded down to whole points.
  it.each([
    [4000n, 100, 40n],
    [4000n, 150, 60n],
    [4000n, 200, 80n],
    [8000n, 150, 120n],
    [15000n, 100, 150n],
    [15000n, 125, 187n],
    [15000n, 175, 262n],
    [15000n, 225, 337n],
    [99n, 100, 0n],
    [4000n, 0, 0n],
  ])('gives for %s at rate %s: %s', (goods, rate, points) => {
    expect(of([part('a', goods)], rate)).toEqual({ a: points });
  });

  it('counts in the currency of the Market', () => {
    expect(of([part('a', 4000n)], 1, 1n)).toEqual({ a: 40n });
  });

  it('gives nothing for delivery or for what store credit paid', () => {
    expect(of([part('a', 4000n, 1000n)], 100)).toEqual({ a: 40n });
    // A$45 credit on A$80 goods and A$10 delivery: A$40 of the goods was paid with credit.
    expect(of([part('a', 8000n, 1000n, 4500n)], 100)).toEqual({ a: 40n });
    expect(of([part('a', 8000n, 1000n, 9000n)], 100)).toEqual({ a: 0n });
  });

  it('rounds once for the whole order, then splits by amount', () => {
    // Rounding each half would give 18.
    expect(of([part('a', 950n), part('b', 950n)], 100)).toEqual({ a: 10n, b: 9n });
    // Two shops, A$1.25 of credit: A$1 of it on goods, so 39 points and not 38.
    const two = pointsOfOrder(
      [part('a', 2000n, 500n, 63n), part('b', 2000n, 500n, 62n)],
      100,
      100n,
    );
    expect(total(two)).toBe(39n);
  });

  it('always splits to the whole, whatever the amounts', () => {
    for (let n = 1n; n <= 60n; n += 1n) {
      const parts = [part('c', 333n * n), part('a', 777n + n), part('b', 1n), part('d', 5019n - n)];
      const goods = parts.reduce((sum, { goods: own }) => sum + own, 0n);
      const points = pointsOfOrder(parts, 150, 100n);
      expect(total(points)).toBe((goods * 150n) / 10000n);
      expect(points).toEqual(pointsOfOrder([...parts].reverse(), 150, 100n));
    }
  });

  it('gives a part paid with credit alone nothing', () => {
    expect(of([part('a', 5000n, 0n, 5000n), part('b', 5000n)], 100)).toEqual({ a: 0n, b: 50n });
  });

  it('gives nothing for an order without goods', () => {
    expect(of([part('a', 0n, 500n)], 100)).toEqual({ a: 0n });
    expect(of([], 100)).toEqual({});
  });
});

describe('the points left after refunds', () => {
  it('takes the share of the goods, and ends at exactly zero', () => {
    expect(keptPoints(160n, 8000n, 0n)).toBe(160n);
    expect(keptPoints(160n, 8000n, 2667n)).toBe(106n);
    expect(keptPoints(160n, 8000n, 5334n)).toBe(53n);
    expect(keptPoints(160n, 8000n, 8000n)).toBe(0n);
  });

  it('never leaves less than nothing or more than was given', () => {
    expect(keptPoints(160n, 8000n, 9000n)).toBe(0n);
    expect(keptPoints(160n, 8000n, -1n)).toBe(160n);
  });

  it('only falls as refunds grow', () => {
    let last = 7n;
    for (let refunded = 0n; refunded <= 999n; refunded += 1n) {
      const kept = keptPoints(7n, 999n, refunded);
      expect(kept <= last).toBe(true);
      last = kept;
    }
    expect(last).toBe(0n);
  });
});
