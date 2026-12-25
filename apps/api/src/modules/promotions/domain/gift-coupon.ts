import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { ApologyStatus } from './apology';
import type { PromotionRecord } from './promotion';

// The gift coupon of an admin (source `GIFT`) and its limits. A gift has no order, so what one
// customer may be given counts by the calendar month of the Market's zone, whoever gives it; the
// month of the admin is one sum with the apology coupons. Within both limits a gift is given at
// once; above either one it waits for a second, different admin.
//
// What a gift is worth is fixed when it is asked for and carried by the coupon itself: its amount,
// or the most one use of a percentage may take off. A later edit of the promotion cannot raise it.

/** The same life as an apology's: given at once, or waiting and then decided once. */
export type GiftStatus = ApologyStatus;

/** Which limit sent the gift to a second admin. */
export const GIFT_LIMITS = ['CUSTOMER', 'MONTH'] as const;
export type GiftLimit = (typeof GIFT_LIMITS)[number];

/** Why a second admin declines a gift. */
export const GIFT_DECLINE_REASONS = [
  'NOT_JUSTIFIED',
  'AMOUNT_TOO_HIGH',
  'DUPLICATE',
  'WRONG_CUSTOMER',
  'OTHER',
] as const;
export type GiftDeclineReason = (typeof GIFT_DECLINE_REASONS)[number];

/** The Market's limits, in minor units of its currency. */
export interface GiftLimits {
  /** What one customer may be given in a calendar month, whoever gives it. */
  readonly perCustomerMonthlyMinor: bigint;
  /** What one admin may give in a calendar month, gifts and apologies together. */
  readonly monthlyPerStaffMinor: bigint;
}

export interface GiftCouponRecord {
  readonly id: Id<'GiftCoupon'>;
  readonly promotionId: Id<'Promotion'>;
  readonly customerAccountId: Id<'Account'>;
  /** What one use takes off, of a promotion with a fixed amount. Exactly one of the two is set. */
  readonly amountMinor: bigint | null;
  /** The most one use takes off, of a promotion with a percentage. */
  readonly capMinor: bigint | null;
  readonly maxUses: number;
  /** The most the gift can cost: what counts towards the limits. */
  readonly valueMinor: bigint;
  readonly currency: string;
  /** For the admins only; needed above a limit; blanked when the customer's account is deleted. */
  readonly note: string | null;
  readonly endsAt: Temporal.Instant | null;
  readonly issueKey: string;
  /** `YYYY-MM` in the Market's zone: the month it counts in, also when approved later. */
  readonly localMonth: string;
  readonly status: GiftStatus;
  /** Null when it was given at once. */
  readonly overLimit: GiftLimit | null;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly declineReason: GiftDeclineReason | null;
  /** Set when the coupon exists: `GIVEN` and `APPROVED`. */
  readonly couponId: Id<'Coupon'> | null;
}

/**
 * The most one use can take off. A percentage without a cap of its own may take the whole budget of
 * its promotion with one use. Null when the promotion bounds neither.
 */
export const perUseOf = (
  promotion: Pick<PromotionRecord, 'reward' | 'capMinor' | 'budgetMinor'>,
): bigint | null =>
  promotion.reward.kind === 'FIXED'
    ? promotion.reward.amount
    : (promotion.capMinor ?? promotion.budgetMinor);

/**
 * What the gift is worth at most: every use at its full value. Null when nothing bounds one use.
 * The budget never makes the value smaller, as an admin can raise it later.
 */
export function giftWorthOf(
  promotion: Pick<PromotionRecord, 'reward' | 'capMinor' | 'budgetMinor'>,
  wish: { readonly amountMinor: bigint | null; readonly maxUses: number },
): Pick<GiftCouponRecord, 'amountMinor' | 'capMinor' | 'valueMinor'> | null {
  const isFixed = promotion.reward.kind === 'FIXED';
  const perUse = isFixed && wish.amountMinor !== null ? wish.amountMinor : perUseOf(promotion);
  if (perUse === null) return null;
  return {
    amountMinor: isFixed ? perUse : null,
    capMinor: isFixed ? null : perUse,
    valueMinor: perUse * BigInt(wish.maxUses),
  };
}

/** Which limit a gift of `value` would pass, or null. Exactly at a limit is within it. */
export function giftOverLimitOf(input: {
  readonly value: bigint;
  /** Counted for this customer in this month already, whoever gave it. */
  readonly usedByCustomer: bigint;
  /** Counted for this admin in this month already, apologies included. */
  readonly usedInMonth: bigint;
  readonly limits: GiftLimits;
}): GiftLimit | null {
  if (input.usedByCustomer + input.value > input.limits.perCustomerMonthlyMinor) return 'CUSTOMER';
  if (input.usedInMonth + input.value > input.limits.monthlyPerStaffMinor) return 'MONTH';
  return null;
}
