import type { SystemPurpose } from './promotion';
import { REDEMPTION_KINDS, type RedemptionKind, type RedemptionStatus } from './redemption';

/** The kinds of discount the cost is split by (an order's head row is never one of them). */
export const DISCOUNT_COST_KINDS = ['PROMOTION', 'FIRST_ORDER', 'FREE_SHIPPING'] as const;
export type DiscountCostKind = (typeof DISCOUNT_COST_KINDS)[number];

/**
 * `public`: one code anybody may type. `generated`: codes made one by one, and personal coupons.
 * `points`: the coupons and free deliveries buyers took with points, all of one promotion that the
 * platform keeps for them (marketing plan PR 6.3).
 */
export type PromotionCodeKind = 'public' | 'generated' | 'points';

/** How a promotion is used; null when it needs no code. Its type and purpose never change. */
export const codeKindOf = (
  type: string,
  purpose: SystemPurpose | null,
): PromotionCodeKind | null => {
  if (purpose === 'POINTS_REWARD') return 'points';
  return type === 'CART_CODE' ? 'public' : type === 'BATCH_CODE' ? 'generated' : null;
};

/** Money in minor units of the asked currency: the whole discount and who funded it. */
export interface DiscountCostAmounts {
  readonly amount: bigint;
  readonly platformShare: bigint;
  readonly sellerShare: bigint;
}

/** One kind's discounts that still stand: how many redemptions (uses), and their cost. */
export interface DiscountCostByKind extends DiscountCostAmounts {
  readonly kind: DiscountCostKind;
  readonly uses: number;
}

/**
 * The part of the `PROMOTION` discounts that came with a code or a coupon (marketing plan PR 1.6),
 * without {@link DiscountCostPoints}. It is inside that kind, never beside it.
 */
export interface DiscountCostCodes extends DiscountCostAmounts {
  readonly uses: number;
  /** Of `uses`, those of a code anybody may type; the rest are generated codes and coupons. */
  readonly publicUses: number;
}

/** The part of the `PROMOTION` discounts that came with a coupon taken with points (PR 6.3). */
export interface DiscountCostPoints extends DiscountCostAmounts {
  readonly uses: number;
}

/**
 * The discounts of the orders whose payment was confirmed in a window, in one currency
 * (dashboards v2, phase 2: the admin's discount cost). Totals only: no order, customer, code or
 * promotion leaves the module.
 * - `kept`: what still stands (CONFIRMED), with `orders` (the orders it discounted) and per kind;
 * - `released`: what the same window's orders gave back since (refunded or cancelled after
 *   payment), never subtracted twice: `kept` already leaves it out.
 */
export interface DiscountCostTotals {
  readonly kept: DiscountCostAmounts & { readonly orders: number };
  readonly byKind: readonly DiscountCostByKind[];
  readonly codes: DiscountCostCodes;
  readonly points: DiscountCostPoints;
  readonly released: DiscountCostAmounts & { readonly orders: number };
}

/** One group of redemptions confirmed in a window, as the store sums them. */
export interface DiscountCostGroup {
  readonly kind: RedemptionKind;
  readonly status: RedemptionStatus;
  /** How the promotion is used; null for one without a code and for every other discount. */
  readonly code: PromotionCodeKind | null;
  readonly rows: number;
  readonly amount: bigint;
  readonly platformShare: bigint;
  readonly sellerShare: bigint;
}

const ZERO: DiscountCostAmounts = { amount: 0n, platformShare: 0n, sellerShare: 0n };

const plus = (a: DiscountCostAmounts, b: DiscountCostAmounts): DiscountCostAmounts => ({
  amount: a.amount + b.amount,
  platformShare: a.platformShare + b.platformShare,
  sellerShare: a.sellerShare + b.sellerShare,
});

const isCostKind = (kind: RedemptionKind): kind is DiscountCostKind =>
  (DISCOUNT_COST_KINDS as readonly string[]).includes(kind);

/**
 * Folds the groups of the redemptions confirmed in a window into the discount cost. A row confirmed
 * in the window is CONFIRMED (it stands) or RELEASED (its order was refunded or cancelled after the
 * payment); a RESERVED row has no confirmation, so the store never hands one. The orders are
 * counted by their head rows (kind ORDER, amount 0, one per redeemed order), so an order with three
 * discounts counts once. Every kind is listed, zeros included, in {@link DISCOUNT_COST_KINDS} order.
 */
export function discountCostOf(groups: readonly DiscountCostGroup[]): DiscountCostTotals {
  let kept = ZERO;
  let released = ZERO;
  let keptOrders = 0;
  let releasedOrders = 0;
  let codes: DiscountCostCodes = { ...ZERO, uses: 0, publicUses: 0 };
  let points: DiscountCostPoints = { ...ZERO, uses: 0 };
  const byKind = new Map<DiscountCostKind, DiscountCostAmounts & { uses: number }>(
    DISCOUNT_COST_KINDS.map((kind) => [kind, { ...ZERO, uses: 0 }]),
  );
  for (const group of groups) {
    if (!(REDEMPTION_KINDS as readonly string[]).includes(group.kind)) {
      throw new RangeError(`unknown redemption kind ${group.kind}`);
    }
    if (group.status === 'RESERVED') {
      throw new RangeError('a reserved redemption has no confirmation');
    }
    const stands = group.status === 'CONFIRMED';
    if (!isCostKind(group.kind)) {
      if (stands) keptOrders += group.rows;
      else releasedOrders += group.rows;
      continue;
    }
    if (stands) {
      kept = plus(kept, group);
      const row = byKind.get(group.kind)!;
      byKind.set(group.kind, { ...plus(row, group), uses: row.uses + group.rows });
      if (group.code === 'points') {
        points = { ...plus(points, group), uses: points.uses + group.rows };
      } else if (group.code !== null) {
        codes = {
          ...plus(codes, group),
          uses: codes.uses + group.rows,
          publicUses: codes.publicUses + (group.code === 'public' ? group.rows : 0),
        };
      }
    } else {
      released = plus(released, group);
    }
  }
  return {
    kept: { ...kept, orders: keptOrders },
    byKind: DISCOUNT_COST_KINDS.map((kind) => ({ kind, ...byKind.get(kind)! })),
    codes,
    points,
    released: { ...released, orders: releasedOrders },
  };
}
