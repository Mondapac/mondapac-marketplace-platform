import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CouponCancelReason, CouponRecord, CouponSource } from '../../domain/coupon';

/** The personal coupons of a Market (`promotions.promotion_coupon_grants` with their code rows). */
export interface CouponRepository {
  find(market: MarketContext, id: Id<'Coupon'>): Promise<CouponRecord | null>;
  findByIssueKey(
    market: MarketContext,
    source: CouponSource,
    issueKey: string,
  ): Promise<CouponRecord | null>;
  /** What the coupons a referrer got for their friends are worth, cancelled ones left out. */
  referrerCouponTotal(market: MarketContext, referrerAccountId: Id<'Account'>): Promise<bigint>;
  /**
   * Stores the coupon and its code row. `duplicate` when its issue key is taken: the caller then
   * fails its unit, so that the code row goes too.
   */
  insert(market: MarketContext, coupon: CouponRecord): Promise<'inserted' | 'duplicate'>;
  /**
   * The coupon with its code row locked, as a checkout locks it: a checkout that takes the coupon
   * at the same time is over before its uses are read here, or finds what this unit did.
   */
  findForUpdate(market: MarketContext, id: Id<'Coupon'>): Promise<CouponRecord | null>;
  /** Cancels an open coupon; false when it was cancelled before. */
  cancel(
    market: MarketContext,
    id: Id<'Coupon'>,
    by: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** Cancels every open coupon of the account; how many. */
  cancelAllOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    reason: Extract<CouponCancelReason, 'ACCOUNT_DELETED'>,
    at: Temporal.Instant,
  ): Promise<number>;
  /** The customer's coupons, newest first, after the coupon `after` when given. */
  listOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: Id<'Coupon'> | null,
  ): Promise<readonly CouponRecord[]>;
  /**
   * The customers with an open coupon, not one of a test, whose own end is from `from` until before
   * `to` or that belongs to one of the promotions; by account id, after `after`.
   */
  ownersOfEnding(
    market: MarketContext,
    ending: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly promotionIds: readonly Id<'Promotion'>[];
    },
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly Id<'Account'>[]>;
}

export const COUPON_REPOSITORY = Symbol('PROMOTIONS_COUPON_REPOSITORY');
