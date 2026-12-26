import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** What a buyer gets for points from promotions: money off, or one free delivery. */
export type PointsCouponGift = (
  | {
      readonly kind: 'AMOUNT';
      /** What the coupon takes off, in minor units of the Market's currency. */
      readonly amountMinor: bigint;
    }
  /** One whole delivery charge of one order. */
  | { readonly kind: 'FREE_DELIVERY' }
) & {
  /** The goods the order needs; 0 for none. */
  readonly minSpendMinor: bigint;
};

export interface MakePointsCouponInput {
  /** The key of the coupon: the same redemption gives the same coupon, however late it asks again. */
  readonly redemptionId: string;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly gift: PointsCouponGift;
  /** The coupon is good for this many times 24 hours, counted from `requestedAt`. */
  readonly days: number;
  readonly requestedAt: Temporal.Instant;
}

export type MakePointsCouponAnswer =
  | { readonly outcome: 'made'; readonly couponId: Id<'Coupon'> }
  /** Nothing was made and nothing will be: the points can go back. */
  | { readonly outcome: 'refused'; readonly reason: string };

/**
 * What `loyalty` asks of promotions to make a buyer's coupon from points (marketing plan PR 6.3).
 * Nothing is given while promotions are off or the Market's tax ruling is open.
 */
export interface PromotionsPointsFacade {
  /**
   * Which of these the signed-in customer could be given now, in the order asked. Rule
   * `own-resources`, a customer only.
   */
  canGive(
    context: CallContext,
    gifts: readonly PointsCouponGift[],
  ): Promise<Result<readonly boolean[], { readonly code: string }>>;
  /**
   * Makes the coupon, or answers the one this redemption has already. Rule `system`. An error (and a
   * throw) says nothing about whether it was made: ask again with the same redemption.
   */
  makeCoupon(
    context: CallContext,
    input: MakePointsCouponInput,
  ): Promise<Result<MakePointsCouponAnswer, { readonly code: string }>>;
}

/** Nest token of the {@link PromotionsPointsFacade}, provided and exported by `PromotionsModule`. */
export const PROMOTIONS_POINTS_FACADE = Symbol('PROMOTIONS_POINTS_FACADE');
