import { codeKindOf, discountCostOf, type DiscountCostGroup } from './discount-cost';

const group = (
  kind: DiscountCostGroup['kind'],
  status: DiscountCostGroup['status'],
  rows: number,
  platformShare: bigint,
  sellerShare: bigint,
  code: DiscountCostGroup['code'] = null,
): DiscountCostGroup => ({
  kind,
  code,
  status,
  rows,
  amount: platformShare + sellerShare,
  platformShare,
  sellerShare,
});

describe('discountCostOf', () => {
  it('lists every kind with zeros when nothing was confirmed', () => {
    const zero = { amount: 0n, platformShare: 0n, sellerShare: 0n };
    expect(discountCostOf([])).toEqual({
      kept: { ...zero, orders: 0 },
      byKind: [
        { kind: 'PROMOTION', uses: 0, ...zero },
        { kind: 'FIRST_ORDER', uses: 0, ...zero },
        { kind: 'FREE_SHIPPING', uses: 0, ...zero },
      ],
      codes: { ...zero, uses: 0, publicUses: 0 },
      points: { ...zero, uses: 0 },
      released: { ...zero, orders: 0 },
    });
  });

  it('tells the part of the promotions that came with a code, a given-back one left out', () => {
    const out = discountCostOf([
      group('PROMOTION', 'CONFIRMED', 4, 300n, 700n),
      group('PROMOTION', 'CONFIRMED', 3, 0n, 90n, 'public'),
      group('PROMOTION', 'CONFIRMED', 2, 50n, 0n, 'generated'),
      group('PROMOTION', 'RELEASED', 1, 25n, 0n, 'generated'),
      group('PROMOTION', 'CONFIRMED', 6, 80n, 0n, 'points'),
      group('PROMOTION', 'RELEASED', 1, 10n, 0n, 'points'),
    ]);
    expect(out.codes).toEqual({
      uses: 5,
      publicUses: 3,
      amount: 140n,
      platformShare: 50n,
      sellerShare: 90n,
    });
    // Taken with points: apart from the codes, never in both.
    expect(out.points).toEqual({ uses: 6, amount: 80n, platformShare: 80n, sellerShare: 0n });
    expect(out.byKind[0]).toMatchObject({ uses: 15, amount: 1_220n });
    expect(
      ['CART_CODE', 'BATCH_CODE', 'CART_DISCOUNT'].map((type) => codeKindOf(type, null)),
    ).toEqual(['public', 'generated', null]);
    expect(codeKindOf('BATCH_CODE', 'POINTS_REWARD')).toBe('points');
  });

  it('counts the orders by their head rows and keeps the released discounts apart', () => {
    const out = discountCostOf([
      group('ORDER', 'CONFIRMED', 7, 0n, 0n),
      group('ORDER', 'RELEASED', 2, 0n, 0n),
      group('PROMOTION', 'CONFIRMED', 9, 300n, 700n),
      group('FIRST_ORDER', 'CONFIRMED', 3, 1_500n, 0n),
      group('FREE_SHIPPING', 'CONFIRMED', 1, 900n, 0n),
      group('PROMOTION', 'RELEASED', 2, 50n, 150n),
      group('FIRST_ORDER', 'RELEASED', 1, 500n, 0n),
    ]);
    expect(out.kept).toEqual({
      orders: 7,
      amount: 3_400n,
      platformShare: 2_700n,
      sellerShare: 700n,
    });
    expect(out.byKind).toEqual([
      { kind: 'PROMOTION', uses: 9, amount: 1_000n, platformShare: 300n, sellerShare: 700n },
      { kind: 'FIRST_ORDER', uses: 3, amount: 1_500n, platformShare: 1_500n, sellerShare: 0n },
      { kind: 'FREE_SHIPPING', uses: 1, amount: 900n, platformShare: 900n, sellerShare: 0n },
    ]);
    expect(out.released).toEqual({
      orders: 2,
      amount: 700n,
      platformShare: 550n,
      sellerShare: 150n,
    });
  });

  it('refuses a reserved group and an unknown kind (never a guessed cost)', () => {
    expect(() => discountCostOf([group('PROMOTION', 'RESERVED', 1, 1n, 0n)])).toThrow(RangeError);
    expect(() =>
      discountCostOf([{ ...group('PROMOTION', 'CONFIRMED', 1, 1n, 0n), kind: 'GIFT' as never }]),
    ).toThrow(RangeError);
  });
});
