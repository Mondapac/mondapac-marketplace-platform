import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { GiftCouponRecord, GiftDeclineReason, GiftStatus } from '../../domain/gift-coupon';

/** What a decision writes; everything else of a gift never changes. */
export interface GiftDecision {
  readonly status: Extract<GiftStatus, 'APPROVED' | 'DECLINED'>;
  readonly decidedBy: Id<'Account'>;
  readonly decidedAt: Temporal.Instant;
  readonly declineReason: GiftDeclineReason | null;
  readonly couponId: Id<'Coupon'> | null;
}

/** The gift coupons of the admins (`promotions.promotion_gift_coupons`) and the locks of their limits. */
export interface GiftCouponRepository {
  /**
   * Makes the unit wait for any other one that counts the same admin's month (a gift or an apology)
   * or the same customer's, until that one ends. Always the admin first, then the customer.
   */
  lockLimits(
    market: MarketContext,
    scope: {
      readonly requestedBy: Id<'Account'>;
      readonly customerAccountId: Id<'Account'>;
      readonly localMonth: string;
    },
    now: Temporal.Instant,
  ): Promise<void>;
  /** What counts for the customer in the month, whoever gave it; one cancelled before its use does not. */
  usedByCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint>;
  /** What this admin's gifts count in the month; one cancelled before its use does not. */
  usedInMonth(
    market: MarketContext,
    requestedBy: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint>;
  findByIssueKey(market: MarketContext, issueKey: string): Promise<GiftCouponRecord | null>;
  /** Stores a new one; `duplicate` when its issue key is taken (the caller then fails its unit). */
  insert(market: MarketContext, gift: GiftCouponRecord): Promise<'inserted' | 'duplicate'>;
  find(market: MarketContext, id: Id<'GiftCoupon'>): Promise<GiftCouponRecord | null>;
  /** The row with its lock held until the unit ends, so that it is decided once. */
  findForUpdate(market: MarketContext, id: Id<'GiftCoupon'>): Promise<GiftCouponRecord | null>;
  decide(market: MarketContext, id: Id<'GiftCoupon'>, decision: GiftDecision): Promise<void>;
  /** The waiting ones, the longest wait first, with how many there are in all. */
  listPending(
    market: MarketContext,
    limit: number,
  ): Promise<{ readonly items: readonly GiftCouponRecord[]; readonly total: number }>;
  /** Account deletion: blanks every note about the customer and closes what still waits. */
  forgetCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const GIFT_COUPON_REPOSITORY = Symbol('PROMOTIONS_GIFT_COUPON_REPOSITORY');
