import { chargeAfter, priceOf, shopPointsOf, type ShopPoints } from './shop-points';

const held = (over: Partial<ShopPoints>): ShopPoints =>
  ({ given: 105n, reversed: 0n, state: 'FINAL', pricePer100: 150n, ...over }) as ShopPoints;

describe('the extra points of a shop', () => {
  it.each([
    [8_000n, 0n, 8_000n, 100n, 160n],
    [8_000n, 2_000n, 8_000n, 100n, 120n],
    [99n, 0n, 99n, 100n, 1n],
    [49n, 0n, 49n, 100n, 0n],
    [80n, 0n, 80n, 1n, 160n],
  ])(
    'for goods of %s with %s of %s in credit, %s minor units a major one, are %s at 2 each',
    (goods, credit, total, minorUnits, points) => {
      expect(shopPointsOf({ credit, total }, goods, 2, minorUnits)).toBe(points);
    },
  );

  it('cost the price of 100 for each 100, rounded half up', () => {
    expect([priceOf(100n, 100n), priceOf(105n, 150n), priceOf(1n, 49n)]).toEqual([100n, 158n, 0n]);
  });

  it('are charged when they become final, and only for what is left', () => {
    const waiting = held({ state: 'WAITING', reversed: 5n });
    expect(chargeAfter(waiting, held({ state: 'WAITING', reversed: 9n }))).toBeNull();
    expect(chargeAfter(waiting, held({ state: 'ENDED', reversed: 105n }))).toBeNull();
    expect(chargeAfter(waiting, held({ reversed: 5n }))).toEqual({
      kind: 'CHARGE',
      points: 100n,
      amount: 150n,
    });
  });

  it('give back step by step no more and no less than was charged', () => {
    let returned = 0n;
    for (let reversed = 0n; reversed < 105n; reversed += 1n) {
      const step = chargeAfter(held({ reversed }), held({ reversed: reversed + 1n }));
      expect(step?.kind).toBe('RETURN');
      returned += step!.amount;
    }
    expect(returned).toBe(priceOf(105n, 150n));
  });
});
