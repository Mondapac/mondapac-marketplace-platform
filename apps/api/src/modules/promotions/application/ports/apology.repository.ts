import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ApologyDeclineReason, ApologyRecord, ApologyStatus } from '../../domain/apology';

/** What a decision writes; everything else of an apology never changes. */
export interface ApologyDecision {
  readonly status: Extract<ApologyStatus, 'APPROVED' | 'DECLINED'>;
  readonly decidedBy: Id<'Account'>;
  readonly decidedAt: Temporal.Instant;
  readonly declineReason: ApologyDeclineReason | null;
  readonly couponId: Id<'Coupon'> | null;
}

/** The apologies of a Market (`promotions.promotion_apologies`) and the locks their limits need. */
export interface ApologyRepository {
  /**
   * Makes the unit wait for any other one that counts the same order, or the same admin's month,
   * until that one ends. Always the admin's month first, then the order.
   */
  lockLimits(
    market: MarketContext,
    scope: {
      readonly requestedBy: Id<'Account'>;
      readonly localMonth: string;
      readonly orderId: Id<'Order'>;
    },
    now: Temporal.Instant,
  ): Promise<void>;
  /** What counts on the order now, whoever gave it; a coupon cancelled before its use does not. */
  usedOnOrder(market: MarketContext, orderId: Id<'Order'>): Promise<bigint>;
  /** What counts in the admin's month now; a coupon cancelled before its use does not. */
  usedInMonth(
    market: MarketContext,
    requestedBy: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint>;
  findByIssueKey(market: MarketContext, issueKey: string): Promise<ApologyRecord | null>;
  /** Stores a new one; `duplicate` when its issue key is taken (the caller then fails its unit). */
  insert(market: MarketContext, apology: ApologyRecord): Promise<'inserted' | 'duplicate'>;
  find(market: MarketContext, id: Id<'CouponApology'>): Promise<ApologyRecord | null>;
  /** The row with its lock held until the unit ends, so that it is decided once. */
  findForUpdate(market: MarketContext, id: Id<'CouponApology'>): Promise<ApologyRecord | null>;
  decide(market: MarketContext, id: Id<'CouponApology'>, decision: ApologyDecision): Promise<void>;
  /** The waiting ones, the longest wait first, with how many there are in all. */
  listPending(
    market: MarketContext,
    limit: number,
  ): Promise<{ readonly items: readonly ApologyRecord[]; readonly total: number }>;
  /** The apologies behind these coupons, by coupon. */
  ofCoupons(
    market: MarketContext,
    couponIds: readonly Id<'Coupon'>[],
  ): Promise<ReadonlyMap<Id<'Coupon'>, ApologyRecord>>;
  /** Account deletion: blanks every note about the customer and closes what still waits. */
  forgetCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const APOLOGY_REPOSITORY = Symbol('PROMOTIONS_APOLOGY_REPOSITORY');
