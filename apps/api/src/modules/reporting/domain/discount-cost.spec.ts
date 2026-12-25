import {
  codeTotalsOf,
  discountCostOf as costOf,
  sharesBp,
  type DiscountCost,
  type DiscountTotals,
  type RewardTotals,
} from './discount-cost';

const NO_REWARDS: RewardTotals = { allowed: false, orders: 0, uses: 0, amount: 0n };

/** With a GMV of 100,000 and no commission rewards unless the test is about them. */
const discountCostOf = (
  current: DiscountTotals,
  previous: DiscountTotals,
  gmv = 100_000n,
  rewards = { current: NO_REWARDS, previous: NO_REWARDS },
): DiscountCost => costOf(current, previous, rewards, gmv);

const totals = (
  orders: number,
  kinds: { promotion?: [bigint, bigint]; firstOrder?: bigint; freeShipping?: bigint },
  released: { orders: number; amount: bigint } = { orders: 0, amount: 0n },
  uses: { firstOrder?: number; freeShipping?: number } = {},
): DiscountTotals => {
  const [promoPlatform, promoSeller] = kinds.promotion ?? [0n, 0n];
  const first = kinds.firstOrder ?? 0n;
  const ship = kinds.freeShipping ?? 0n;
  const platformShare = promoPlatform + first + ship;
  return {
    kept: {
      orders,
      amount: platformShare + promoSeller,
      platformShare,
      sellerShare: promoSeller,
    },
    byKind: [
      {
        kind: 'promotion',
        uses: orders,
        amount: promoPlatform + promoSeller,
        platformShare: promoPlatform,
        sellerShare: promoSeller,
      },
      {
        kind: 'first-order',
        uses: uses.firstOrder ?? 1,
        amount: first,
        platformShare: first,
        sellerShare: 0n,
      },
      {
        kind: 'free-shipping',
        uses: uses.freeShipping ?? 0,
        amount: ship,
        platformShare: ship,
        sellerShare: 0n,
      },
    ],
    codes: { uses: 0, publicUses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
    released: {
      orders: released.orders,
      amount: released.amount,
      platformShare: released.amount,
      sellerShare: 0n,
    },
    returned: { orders: 0, amount: 0n },
  };
};

describe('discountCostOf', () => {
  describe('with the commission rewards of shop referrals', () => {
    const rewards = (
      uses: number,
      amount: bigint,
      allowed = true,
      orders = uses,
    ): RewardTotals => ({
      allowed,
      orders,
      uses,
      amount,
    });
    const cost = (current: RewardTotals, previous = NO_REWARDS, orders = 10) => {
      const out = discountCostOf(
        totals(orders, { promotion: [1_000n, 2_000n] }),
        totals(10, { promotion: [0n, 4_000n] }),
        100_000n,
        { current, previous },
      );
      if (out.status !== 'available') throw new Error('expected an answer');
      return out;
    };
    const row = (out: ReturnType<typeof cost>) =>
      out.byKind.find((one) => one.kind === 'seller-referral');

    it('adds them to the total and to what Mondapac funds, on a row of their own', () => {
      const out = cost(rewards(6, 1_000n), rewards(9, 1_000n));
      expect(out).toMatchObject({
        orders: 10,
        amount: 4_000n,
        platformShare: 2_000n,
        sellerShare: 2_000n,
        platformShareBp: 5000,
        gmvShareBp: 400,
        previousAmount: 5_000n,
      });
      expect(out.byKind.at(-1)).toEqual({
        kind: 'seller-referral',
        uses: 6,
        amount: 1_000n,
        platformShare: 1_000n,
        shareBp: 2500,
      });
      expect(out.byKind.reduce((sum, one) => sum + (one.shareBp ?? 0), 0)).toBe(10_000);
    });

    it('has no such row where the Market gives none, but keeps past cost in sight', () => {
      expect(row(cost(NO_REWARDS))).toBeUndefined();
      expect(row(cost(rewards(0, 0n)))).toMatchObject({ uses: 0, amount: 0n });
      expect(row(cost(rewards(7, 700n, false)))).toMatchObject({ uses: 7, amount: 700n });
    });

    it('holds one to four uses back', () => {
      expect(row(cost(rewards(4, 900n)))).toEqual({
        kind: 'seller-referral',
        uses: null,
        amount: null,
        platformShare: null,
        shareBp: null,
      });
    });

    it('answers for rewards alone, never when they would tell one to four discounted orders', () => {
      const alone = (current: RewardTotals, orders = 0) =>
        discountCostOf(
          totals(orders, orders === 0 ? {} : { firstOrder: 2_000n }),
          totals(0, {}),
          100_000n,
          { current, previous: NO_REWARDS },
        );
      expect(alone(rewards(5, 900n))).toMatchObject({
        status: 'available',
        orders: 0,
        amount: 900n,
        sellerShare: 0n,
      });
      expect(alone(rewards(4, 900n))).toEqual({
        status: 'not-enough-data',
        orders: 4,
        minimum: 5,
      });
      expect(alone(rewards(50, 900n), 2)).toEqual({
        status: 'not-enough-data',
        orders: 2,
        minimum: 5,
      });
    });

    it('never tells the amount of one to four orders of the period before', () => {
      const against = (previous: DiscountTotals, before = NO_REWARDS) => {
        const out = discountCostOf(totals(0, {}), previous, 100_000n, {
          current: rewards(6, 90_000n),
          previous: before,
        });
        if (out.status !== 'available') throw new Error('expected an answer');
        return [out.previousAmount, out.change.state];
      };
      const few = totals(4, { firstOrder: 20_000n });
      expect(against(few)).toEqual([null, 'na']);
      expect(against(few, rewards(9, 20_000n))).toEqual([null, 'na']);
      expect(against(totals(0, {}), rewards(4, 20_000n))).toEqual([null, 'na']);
      expect(against(totals(0, {}), rewards(5, 20_000n))).toEqual([20_000n, 'ok']);
      expect(against(totals(5, { firstOrder: 20_000n }))).toEqual([20_000n, 'ok']);
    });

    it('refuses sums that cannot be', () => {
      expect(() => cost(rewards(6, -1n))).toThrow(RangeError);
      expect(() => cost(rewards(6, 1n, true, 7))).toThrow(RangeError);
    });
  });

  it('holds the amounts back below five discounted orders', () => {
    expect(discountCostOf(totals(4, { firstOrder: 2_000n }), totals(0, {}))).toEqual({
      status: 'not-enough-data',
      orders: 4,
      minimum: 5,
    });
  });

  it('answers the shares, the kinds and the change against the period before', () => {
    const out = discountCostOf(
      totals(
        5,
        { promotion: [2_000n, 6_000n], firstOrder: 2_000n },
        { orders: 5, amount: 500n },
        { firstOrder: 5 },
      ),
      totals(9, { promotion: [1_000n, 9_000n] }),
    );
    expect(out).toEqual({
      status: 'available',
      orders: 5,
      amount: 10_000n,
      platformShare: 4_000n,
      sellerShare: 6_000n,
      platformShareBp: 4000,
      gmvShareBp: 1000,
      change: { value: 0, direction: 'flat', state: 'ok' },
      previousAmount: 10_000n,
      byKind: [
        { kind: 'promotion', uses: 5, amount: 8_000n, platformShare: 2_000n, shareBp: 8000 },
        { kind: 'first-order', uses: 5, amount: 2_000n, platformShare: 2_000n, shareBp: 2000 },
        { kind: 'free-shipping', uses: 0, amount: 0n, platformShare: 0n, shareBp: 0 },
        { kind: 'coupon', uses: 0, amount: 0n, platformShare: 0n, shareBp: 0 },
      ],
      released: { orders: 5, amount: 500n },
      returned: { orders: 0, amount: 0n },
      refundsCounted: true,
    });
  });

  it('holds back a kind of 1 to 4 uses and a released of 1 to 4 orders, alone', () => {
    const out = discountCostOf(
      totals(
        6,
        { promotion: [2_000n, 6_000n], firstOrder: 2_000n },
        { orders: 4, amount: 500n },
        { firstOrder: 4 },
      ),
      totals(9, { promotion: [1_000n, 9_000n] }),
    );
    if (out.status !== 'available') throw new Error('expected available');
    expect(out.amount).toBe(10_000n);
    expect(out.byKind).toEqual([
      { kind: 'promotion', uses: 6, amount: 8_000n, platformShare: 2_000n, shareBp: 8000 },
      { kind: 'first-order', uses: null, amount: null, platformShare: null, shareBp: null },
      { kind: 'free-shipping', uses: 0, amount: 0n, platformShare: 0n, shareBp: 0 },
      { kind: 'coupon', uses: 0, amount: 0n, platformShare: 0n, shareBp: 0 },
    ]);
    expect(out.released).toBeNull();
  });

  it('moves what came with a code from the promotions to its own row, and the total stays', () => {
    const before = totals(20, { promotion: [2_000n, 6_000n], firstOrder: 2_000n }, undefined, {
      firstOrder: 6,
    });
    const codes = {
      uses: 8,
      publicUses: 3,
      amount: 3_000n,
      platformShare: 1_000n,
      sellerShare: 2_000n,
    };
    const old = discountCostOf(before, before);
    const now = discountCostOf({ ...before, codes }, before);
    if (old.status !== 'available' || now.status !== 'available') throw new Error('expected both');
    const { byKind } = now;
    expect({ ...now, byKind: [] }).toEqual({ ...old, byKind: [] });
    expect(byKind).toEqual([
      { kind: 'promotion', uses: 12, amount: 5_000n, platformShare: 1_000n, shareBp: 5000 },
      { kind: 'first-order', uses: 6, amount: 2_000n, platformShare: 2_000n, shareBp: 2000 },
      { kind: 'free-shipping', uses: 0, amount: 0n, platformShare: 0n, shareBp: 0 },
      { kind: 'coupon', uses: 8, amount: 3_000n, platformShare: 1_000n, shareBp: 3000 },
    ]);
    expect(byKind.reduce((sum, row) => sum + row.amount!, 0n)).toBe(now.amount);
    // Never more than the promotions they are part of.
    for (const wrong of [
      { ...codes, uses: 21 },
      { ...codes, publicUses: 9 },
      { ...codes, amount: 4_500n, platformShare: 2_500n },
    ]) {
      expect(() => discountCostOf({ ...before, codes: wrong }, before)).toThrow(RangeError);
    }
  });

  it('has no share of GMV without sales', () => {
    const out = discountCostOf(totals(6, { firstOrder: 5_000n }), totals(0, {}), 0n);
    expect(out.status === 'available' && out.gmvShareBp).toBeNull();
  });

  it('tells what refunds gave back apart, holds it back at 1 to 4 orders, says when not counted', () => {
    const now = totals(6, { firstOrder: 5_000n });
    const of = (returned: DiscountTotals['returned']) => {
      const out = discountCostOf({ ...now, returned }, now);
      if (out.status !== 'available') throw new Error('expected available');
      return { returned: out.returned, refundsCounted: out.refundsCounted, amount: out.amount };
    };
    const seven = { orders: 7, amount: 900n };
    expect(of(seven)).toEqual({ returned: seven, refundsCounted: true, amount: 5_000n });
    expect(of({ orders: 4, amount: 900n })).toMatchObject({ returned: null, refundsCounted: true });
    expect(of(null)).toEqual({ returned: null, refundsCounted: false, amount: 5_000n });
    expect(() => of({ orders: 1, amount: -1n })).toThrow(RangeError);
  });

  it('reads the change as ok at exactly 100.00 before and n/a at 0 before', () => {
    const at = discountCostOf(
      totals(6, { firstOrder: 5_000n }),
      totals(6, { firstOrder: 10_000n }),
    );
    expect(at.status === 'available' && at.change).toEqual({
      value: -5000,
      direction: 'down',
      state: 'ok',
    });
    const zero = discountCostOf(totals(6, { firstOrder: 5_000n }), totals(0, {}));
    expect(zero.status === 'available' && zero.change.state).toBe('na');
  });

  it('reads the change as n/a below 100.00 of the currency before, and a zero cost has no shares', () => {
    const out = discountCostOf(totals(6, {}), totals(6, { firstOrder: 9_999n }));
    if (out.status !== 'available') throw new Error('expected available');
    expect(out.change.state).toBe('na');
    expect(out.platformShareBp).toBeNull();
    expect(out.byKind.every((row) => row.shareBp === null)).toBe(true);
  });

  it('refuses totals whose shares or kinds do not add up', () => {
    const good = totals(5, { promotion: [100n, 100n] });
    expect(() =>
      discountCostOf({ ...good, kept: { ...good.kept, sellerShare: 99n } }, good),
    ).toThrow(RangeError);
    expect(() => discountCostOf({ ...good, byKind: good.byKind.slice(1) }, good)).toThrow(
      RangeError,
    );
    expect(() =>
      discountCostOf(good, { ...good, released: { ...good.released, orders: -1 } }),
    ).toThrow(RangeError);
  });
});

describe('codeTotalsOf', () => {
  it('sums the promotions used with a code and counts the public ones apart', () => {
    const one = (key: string, uses: number) => ({
      key,
      uses,
      amount: 30n,
      platformShare: 10n,
      sellerShare: 20n,
    });
    expect(
      codeTotalsOf(
        [one('sale', 9), one('spring', 4), one('batch', 2)],
        new Map([
          ['spring', 'public'],
          ['batch', 'generated'],
          ['unused', 'generated'],
        ]),
      ),
    ).toEqual({ uses: 6, publicUses: 4, amount: 60n, platformShare: 20n, sellerShare: 40n });
  });
});

describe('sharesBp', () => {
  it('gives thirds 3334, 3333, 3333: the left point to the earlier entry on a tie', () => {
    expect(sharesBp([1n, 1n, 1n], 3n)).toEqual([3334, 3333, 3333]);
  });

  it('always adds up to 10000, the left points to the largest remainders', () => {
    const shares = sharesBp([1n, 2n, 4n], 7n);
    expect(shares).toEqual([1429, 2857, 5714]);
    expect(shares.reduce((sum, value) => sum! + value!, 0)).toBe(10_000);
  });

  it('is null for every entry when the whole is zero', () => {
    expect(sharesBp([0n, 0n], 0n)).toEqual([null, null]);
  });
});
