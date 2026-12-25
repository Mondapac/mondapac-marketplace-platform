import { Temporal } from '@mondapac/shared-kernel';
import type { CalculationOutput } from './calculation/types';
import {
  budgetMonthOf,
  kindOfKey,
  limitedUnits,
  limitedUnitsByLine,
  sameDiscounts,
  sellerSharesOf,
  summaryOf,
  type DiscountSummary,
} from './redemption';

const output = (lines: { id: string; promo: string; amount: bigint }[]): CalculationOutput => ({
  currency: 'AUD',
  lines: lines.map((line) => ({
    lineId: line.id,
    gross: 1000n,
    discount: line.amount,
    net: 1000n - line.amount,
    allocations:
      line.amount === 0n
        ? []
        : [
            {
              promotionId: line.promo,
              layer: 'ITEM',
              amount: line.amount,
              sellerShare: line.amount,
              platformShare: 0n,
            },
          ],
  })),
  shipping: [],
  applied: [],
  gifts: [],
  code: 'NONE',
  totals: {
    goodsGross: 0n,
    goodsDiscount: 0n,
    goodsNet: 0n,
    sellerShare: 0n,
    platformShare: 0n,
    shippingGross: 0n,
    shippingDiscount: 0n,
    shippingNet: 0n,
    payable: 0n,
  },
});

describe('redemption domain', () => {
  it('names the kind of a promotion key', () => {
    expect(kindOfKey('first-order')).toEqual({ kind: 'FIRST_ORDER', promotionId: null });
    expect(kindOfKey('free-shipping:BNE')).toEqual({ kind: 'FREE_SHIPPING', promotionId: null });
    expect(kindOfKey('0199-x')).toEqual({ kind: 'PROMOTION', promotionId: '0199-x' });
  });

  it('leaves the reason of a delivery discount out of the comparison', () => {
    const withReason = (reason: 'threshold' | 'both'): CalculationOutput => ({
      ...output([]),
      shipping: [
        {
          shippingId: 'sh',
          gross: 800n,
          discount: 800n,
          net: 0n,
          reason,
          allocations: [
            {
              promotionId: 'free-shipping:BNE',
              layer: 'SHIPPING',
              amount: 800n,
              sellerShare: 0n,
              platformShare: 800n,
            },
          ],
        },
      ],
    });
    const summary = summaryOf(withReason('threshold'));
    expect(summary.shipping[0]).not.toHaveProperty('reason');
    expect(sameDiscounts(summary, summaryOf(withReason('both')))).toBe(true);
  });

  it('takes the budget month in the Market zone, not in UTC', () => {
    // 31 Oct 14:30 UTC is already 1 Nov in Brisbane (UTC+10) and still 31 Oct in New York.
    const at = Temporal.Instant.from('2026-10-31T14:30:00Z');
    expect(budgetMonthOf(at, 'Australia/Brisbane')).toBe('2026-11');
    expect(budgetMonthOf(at, 'America/New_York')).toBe('2026-10');
    expect(budgetMonthOf(Temporal.Instant.from('2026-01-05T00:00:00Z'), 'UTC')).toBe('2026-01');
  });

  it('compares discounts whatever order their parts came in, and only what was discounted', () => {
    const a: DiscountSummary = {
      applied: [
        { promotionId: 'p1', amount: 5n, sellerShare: 5n, platformShare: 0n },
        { promotionId: 'p2', amount: 3n, sellerShare: 0n, platformShare: 3n },
      ],
      lines: [
        { lineId: 'l1', discount: 5n, sellerShare: 5n, platformShare: 0n },
        { lineId: 'l2', discount: 3n, sellerShare: 0n, platformShare: 3n },
      ],
      shipping: [],
    };
    const b: DiscountSummary = {
      applied: [...a.applied].reverse(),
      lines: [...a.lines].reverse(),
      shipping: [],
    };
    expect(sameDiscounts(a, b)).toBe(true);
    expect(
      sameDiscounts(a, { ...b, lines: [{ ...b.lines[0]!, platformShare: 1n }, b.lines[1]!] }),
    ).toBe(false);
    expect(summaryOf(output([{ id: 'l1', promo: 'p', amount: 0n }])).lines).toEqual([]);
  });

  it('counts the units of a limited promotion the way the calculation covers them', () => {
    const lines = [
      { id: 'a', sellerId: 's', productId: 'x', unitPrice: 500n, quantity: 3 },
      { id: 'b', sellerId: 's', productId: 'y', unitPrice: 900n, quantity: 2 },
      { id: 'c', sellerId: 's', productId: 'z', unitPrice: 900n, quantity: 4 },
    ];
    const out = output([
      { id: 'a', promo: 'f', amount: 100n },
      { id: 'b', promo: 'f', amount: 100n },
      { id: 'c', promo: 'other', amount: 100n },
    ]);
    // Dearest first: b (2 units), then a (3 of the 5 left); c is another promotion's.
    expect(limitedUnits(lines, out, 'f', 10)).toBe(5);
    expect(limitedUnits(lines, out, 'f', 4)).toBe(4);
    expect(limitedUnits(lines, out, 'f', 1)).toBe(1);
    expect([...limitedUnitsByLine(lines, out, 'f', 4)]).toEqual([
      ['b', 2],
      ['a', 2],
    ]);
    // A line the limit does not reach is not in it.
    expect([...limitedUnitsByLine(lines, out, 'f', 2)]).toEqual([['b', 2]]);
  });

  describe('sellerSharesOf', () => {
    const part = (promotionId: string, sellerShare: bigint, platformShare: bigint) => ({
      promotionId,
      layer: 'ITEM' as const,
      amount: sellerShare + platformShare,
      sellerShare,
      platformShare,
    });
    const goods = (lineId: string, ...allocations: ReturnType<typeof part>[]) => ({
      lineId,
      gross: 1000n,
      discount: 0n,
      net: 1000n,
      allocations,
    });
    const delivery = (shippingId: string, ...allocations: ReturnType<typeof part>[]) => ({
      shippingId,
      gross: 1000n,
      discount: 0n,
      net: 1000n,
      reason: 'threshold' as const,
      allocations,
    });
    const applied = (promotionId: string, sellerShare: bigint, platformShare: bigint) =>
      part(promotionId, sellerShare, platformShare);
    const sellerOfLine = new Map([
      ['l1', 'shop-b'],
      ['l2', 'shop-a'],
      ['l3', 'shop-b'],
    ]);
    const sellerOfShipping = new Map([
      ['s1', 'shop-a'],
      ['s2', null],
    ]);

    it('adds the lines of one seller up, keeps the payers apart and sorts', () => {
      expect(
        sellerSharesOf(
          {
            lines: [
              goods('l1', part('promo-2', 0n, 70n), part('promo-1', 30n, 10n)),
              goods('l2', part('promo-2', 0n, 31n)),
              goods('l3', part('promo-2', 0n, 29n), part('promo-1', 5n, 1n)),
            ],
            shipping: [delivery('s1', part('free-shipping:metro', 0n, 800n))],
            applied: [
              applied('promo-1', 35n, 11n),
              applied('promo-2', 0n, 130n),
              applied('free-shipping:metro', 0n, 800n),
            ],
          },
          sellerOfLine,
          sellerOfShipping,
        ),
      ).toEqual({
        unsplit: [],
        shares: [
          ['free-shipping:metro', 'shop-a', true, 0n, 800n],
          ['promo-1', 'shop-b', false, 35n, 11n],
          ['promo-2', 'shop-a', false, 0n, 31n],
          ['promo-2', 'shop-b', false, 0n, 99n],
        ].map(([promotionKey, sellerId, onDelivery, sellerShare, platformShare]) => ({
          promotionKey,
          sellerId,
          onDelivery,
          amount: (sellerShare as bigint) + (platformShare as bigint),
          sellerShare,
          platformShare,
        })),
      });
    });

    it('leaves a discount out whole when a part of it names no seller', () => {
      const result = sellerSharesOf(
        {
          lines: [goods('l1', part('promo-1', 10n, 0n))],
          shipping: [
            delivery('s1', part('free-shipping:metro', 0n, 800n)),
            delivery('s2', part('free-shipping:metro', 0n, 200n)),
          ],
          applied: [applied('promo-1', 10n, 0n), applied('free-shipping:metro', 0n, 1000n)],
        },
        sellerOfLine,
        sellerOfShipping,
      );
      expect(result.shares.map((share) => share.promotionKey)).toEqual(['promo-1']);
      expect(result.unsplit).toEqual(['free-shipping:metro']);
    });
  });
});
