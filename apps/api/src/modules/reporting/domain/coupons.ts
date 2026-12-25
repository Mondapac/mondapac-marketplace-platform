import { MIN_COUNT_BASE } from './admin-kpi';
import type { CodeTotals } from './discount-cost';
import { delta, type Delta } from './period';

/** What promotions tells of its generated codes and personal coupons. */
export interface CouponCounts {
  /** Ended in the period without one use. */
  readonly endedUnused: number;
  /** Null while the platform's coupons are off in the Market. */
  readonly now: { readonly ready: number; readonly endingSoon: number } | null;
}

/** Discounts that came with an apology coupon; null for a viewer who may not see coupons. */
export type ApologyTotals = { readonly uses: number; readonly amount: bigint } | null;

/**
 * How codes and coupons did in the period (marketing plan PR 1.6). `off`: the platform's coupons are
 * off and nothing of them is left to tell, so there is no card. The counts are as they are; the
 * money of 1 to 4 uses is held back (null), so one order's discount is not read off the card.
 */
export type CouponUse =
  | { readonly status: 'off' }
  | {
      readonly status: 'available';
      /** The uses in the paid orders of the period that still stand: the coupons row of the cost. */
      readonly uses: number;
      /** Of them, those of a code anybody may type. */
      readonly publicUses: number;
      readonly previousUses: number;
      /** `na` below five uses in the period before. */
      readonly change: Delta;
      /** What they took off: the amount of the coupons row. Null when held back. */
      readonly amount: bigint | null;
      readonly endedUnused: number;
      /** Part of `uses` and `amount`; its amount is null when held back. */
      readonly apology: { readonly uses: number; readonly amount: bigint | null } | null;
      readonly now: CouponCounts['now'];
      /** False while the older uses are being read: a refunded discount is then still in `amount`. */
      readonly refundsCounted: boolean;
    };

const heldBack = (uses: number, amount: bigint): bigint | null =>
  uses > 0 && uses < MIN_COUNT_BASE ? null : amount;

export function couponUseOf(input: {
  readonly current: CodeTotals;
  readonly previous: CodeTotals;
  readonly counts: CouponCounts;
  readonly apology: ApologyTotals;
  readonly refundsCounted: boolean;
}): CouponUse {
  const { current, previous, counts, apology } = input;
  if (counts.now === null && current.uses === 0 && counts.endedUnused === 0) {
    return { status: 'off' };
  }
  return {
    status: 'available',
    uses: current.uses,
    publicUses: current.publicUses,
    previousUses: previous.uses,
    change: delta(current.uses, previous.uses, MIN_COUNT_BASE),
    amount: heldBack(current.uses, current.amount),
    endedUnused: counts.endedUnused,
    apology:
      apology === null
        ? null
        : {
            uses: apology.uses,
            // Also held back when it would tell the money of the 1 to 4 other uses.
            amount:
              heldBack(current.uses - apology.uses, 0n) === null
                ? null
                : heldBack(apology.uses, apology.amount),
          },
    now: counts.now,
    refundsCounted: input.refundsCounted,
  };
}
