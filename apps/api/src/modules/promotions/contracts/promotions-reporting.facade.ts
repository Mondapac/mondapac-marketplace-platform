import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ComingUp, ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';
import type {
  DiscountCostKind,
  DiscountCostTotals,
  PromotionCodeKind,
} from '../domain/discount-cost';
import type { BudgetLevel } from '../domain/display-status';
import type { ReportedCreditKind } from '../domain/events';
import type { DiscountType, Funding } from '../domain/promotion';

export {
  DISCOUNT_COST_KINDS,
  type DiscountCostAmounts,
  type DiscountCostByKind,
  type DiscountCostCodes,
  type DiscountCostKind,
  type DiscountCostPoints,
  type DiscountCostTotals,
  type PromotionCodeKind,
} from '../domain/discount-cost';
export { BUDGET_WARNING_PERCENT, type BudgetLevel } from '../domain/display-status';
export { REPORTED_CREDIT_KINDS, type ReportedCreditKind } from '../domain/events';

/** The longest window one discount-cost read covers: 13 months of Market days, with a margin. */
export const MAX_DISCOUNT_COST_WINDOW_DAYS = 400;

export interface DiscountCostRequest {
  /** Payment confirmations in `[from, to)`: the instants of the Market days asked. */
  readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
  /** ISO 4217; the Market's currency. A redemption in another currency is not counted. */
  readonly currency: string;
}

export type DiscountCostFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'promotions.unavailable' };

/** The most ids one read of credits answers; more is refused. */
export const MAX_CREDIT_REPORT_IDS = 100;
/** The most rows one page of referral rewards holds. */
export const MAX_CREDIT_REPORT_PAGE = 500;

export type CreditReportFailure = AccessDenied | { readonly code: 'validation.failed' };

/** `pending` is money already committed and counts as `granted` does; `failed` was never paid. */
export type CreditReportState = 'pending' | 'granted' | 'failed';

/**
 * One wallet credit a promotion owes, as reporting records it (Net revenue PR 1.2). Ids, codes and
 * money only: no customer, promotion, wallet journal or failure reason. Its cost is
 * `amount - clawedBack`, and it is the platform's only when `funding` is not `SELLER` (R3). A
 * test-mode note is never answered.
 */
export interface CreditReportRow {
  readonly creditId: Id<'PromotionCredit'>;
  /** The order of a cashback; null for a referral reward, which belongs to no order (R9). */
  readonly orderId: Id<'Order'> | null;
  readonly kind: ReportedCreditKind;
  /** Who pays. Only a CO_FUNDED_CAMPAIGN is co-funded, so a credit is SELLER or PLATFORM. */
  readonly funding: Funding;
  readonly state: CreditReportState;
  /** Minor units; 0 when `failed`. It can fall once, when a waiting cashback is fixed. */
  readonly amount: bigint;
  /** What the wallet really took back after refunds, never what was asked for. */
  readonly clawedBack: bigint;
  readonly currency: string;
  /** When the credit was reserved. It never changes, so the credit keeps its Market day. */
  readonly givenAt: Temporal.Instant;
}

/** A half-open window `[from, to)` of `givenAt`; `from` null means from the first credit. */
export interface CreditReportWindow {
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant;
}

export interface CreditReportPage {
  readonly credits: readonly CreditReportRow[];
  /** The credit id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/** What one discount took from one seller of an order, in minor units. */
export interface DiscountUseSeller {
  readonly sellerId: Id<'Seller'>;
  /** The discount is on the delivery price, not on the goods. */
  readonly onDelivery: boolean;
  readonly amount: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

/**
 * One discount a PAID order took (marketing plan PR 0.8). Ids and money only: no customer and no
 * code. `released`: the order was cancelled after its payment, which gave the discount back; a
 * refund never releases it.
 */
export interface OrderDiscountUse {
  readonly orderId: Id<'Order'>;
  /** The promotion's id, `first-order` or `free-shipping:<zone>`: one use per order and key. */
  readonly key: string;
  readonly kind: DiscountCostKind;
  /** The seller whose own promotion it is; null for a platform or co-funded one and the settings. */
  readonly ownerSellerId: Id<'Seller'> | null;
  /** The kind of discount works on the delivery price. */
  readonly onDelivery: boolean;
  readonly currency: string;
  readonly amount: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
  /** When the order was paid. It never changes, so the use keeps its Market day. */
  readonly confirmedAt: Temporal.Instant;
  readonly released: boolean;
  /**
   * What it took from each seller, adding up to the amounts above; null when that was not recorded
   * (an order placed before promotions kept it), which means not known, never "no seller".
   */
  readonly sellers: readonly DiscountUseSeller[] | null;
}

/** The most orders one page of {@link PromotionsReportingFacade.discountedOrders} holds. */
export const MAX_DISCOUNTED_ORDERS_PAGE = 100;

export interface DiscountedOrdersPage {
  readonly orderIds: readonly Id<'Order'>[];
  /** The order id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/** The key the Market's first-order discount has in {@link RunningDiscounts}. */
export const RUNNING_FIRST_ORDER = 'first-order';
/** The key the Market's free delivery has there: one row for every zone. */
export const RUNNING_FREE_DELIVERY = 'free-shipping';
/** The most rows and the most ranked keys one {@link RunningDiscounts} read takes. */
export const MAX_RUNNING_DISCOUNTS = 50;
export const MAX_RANKED_DISCOUNTS = 5_000;

/** How far a budget is spent. */
export interface RunningBudget {
  /** `month`: the Market's first-order budget is of this calendar month in the Market's zone. */
  readonly period: 'total' | 'month';
  readonly amount: bigint;
  readonly spent: bigint;
  /** Whole percent, rounded down, at most 100. */
  readonly percent: number;
  readonly level: BudgetLevel;
}

export interface RunningDiscount {
  /** The promotion's id, {@link RUNNING_FIRST_ORDER} or {@link RUNNING_FREE_DELIVERY}. */
  readonly key: string;
  /** `market-setting`: it has no promotion, an admin sets it on Settings > Promotions. */
  readonly source: 'promotion' | 'market-setting';
  readonly type: DiscountType | 'FIRST_ORDER';
  /** The name an admin or the seller gave it; null for a Market setting. */
  readonly name: string | null;
  /** The seller whose promotion it is; the store name is null when it cannot be read now. */
  readonly seller: { readonly id: Id<'Seller'>; readonly storeName: string | null } | null;
  readonly payer: Funding;
  readonly endsAt: Temporal.Instant | null;
  /** Null: no limit. */
  readonly budget: RunningBudget | null;
}

/**
 * The discounts a buyer can get now (marketing plan PR 0.8). Test-mode promotions and wallet
 * credits (referral, cashback) are not among them; with promotions off in the Market there are none.
 */
export interface RunningDiscounts {
  /** Every running discount, the Market settings included. */
  readonly running: number;
  /** Whether the Market's own first-order discount and free delivery are on. */
  readonly firstOrderOn: boolean;
  readonly freeDeliveryOn: boolean;
  /** The first ones by the asked rank; those without a rank follow, newest start first. */
  readonly items: readonly RunningDiscount[];
}

/** A coupon ends "soon" within this many days of now, on the Market's calendar. */
export const COUPON_ENDS_SOON_DAYS = 7;

/** One use of a personal coupon by an order paid in the window that still stands. */
export interface CouponOrderUse {
  readonly orderId: Id<'Order'>;
  /** The key of its discount, as in {@link OrderDiscountUse}. */
  readonly key: string;
  readonly amount: bigint;
}

/**
 * The platform's generated codes and personal coupons (marketing plan PR 1.6). A code anybody may
 * type is not among them: it is one code, not a number of coupons. Nothing in test mode counts.
 */
export interface CouponFigures {
  /** Ended in the window, up to now, without one use; a cancelled coupon did not end. */
  readonly endedUnused: number;
  /**
   * What can be used now, and what of it ends within {@link COUPON_ENDS_SOON_DAYS} days. Null while
   * the platform's coupons are off: promotions are off, or the Market waits for its tax ruling.
   */
  readonly now: { readonly ready: number; readonly endingSoon: number } | null;
  /** Null for a caller without `promotions.promotion.view`, the key of the coupons list. */
  readonly apologyUses: readonly CouponOrderUse[] | null;
}

/**
 * How friends invited by buyers did (marketing plan PR 3.10). Counts and money only: no buyer is
 * named. A referral or a reward in test mode never counts.
 */
export interface ReferralFigures {
  /** New invites are taken now, with real rewards: not a test, and the Market has its tax ruling. */
  readonly open: boolean;
  /** Friends who joined by a buyer's invite in the window. */
  readonly invites: number;
  /**
   * Of {@link invites}, those with a delivered first order large enough for the reward recorded by
   * now; one held or refused after that is among them.
   */
  readonly firstOrders: number;
  /** Store credits given in the window to either side, those on their way to the wallet included. */
  readonly credits: { readonly count: number; readonly amount: bigint };
  /** The uses of coupons given for an invite, whenever they were given. */
  readonly couponUses: readonly CouponOrderUse[];
  /** Waiting for an admin now; null while promotions are off, when nobody can decide them. */
  readonly held: number | null;
}

export const PROMOTION_AHEAD_KINDS = [
  'promotion-starts',
  'promotion-ends',
  'coupon-starts',
  'coupon-ends',
] as const;

/**
 * A promotion of the platform that starts or ends soon (dashboard plan PR 3); a coupon is one used
 * with a code. The code itself is never here.
 */
export interface PromotionAhead {
  readonly kind: (typeof PROMOTION_AHEAD_KINDS)[number];
  readonly ends: boolean;
  readonly at: Temporal.Instant;
  readonly promotionId: Id<'Promotion'>;
  readonly name: string;
}

/**
 * What `reporting` reads of promotions for the dashboards (dashboards v2, phase 2) and for Net
 * revenue. Each method is one use case with its own rule; the caller's `CallContext` passes through
 * unchanged. The credit reads are rule `system`: only reporting's worker calls them, as the
 * Market's system actor, after `promotions.credit-changed.v1` or in a backfill.
 */
export interface PromotionsReportingFacade {
  /**
   * The discount cost of the orders paid in the window (`promotions.sum-discount-cost`): keys
   * `commission-payouts.settlement.view` and `promotions.promotion.manage`, a platform admin
   * acting as themselves. One read-only unit.
   */
  discountCost(
    context: CallContext,
    request: DiscountCostRequest,
  ): Promise<Result<DiscountCostTotals, DiscountCostFailure>>;

  /**
   * The cashback of each requested order (1 to {@link MAX_CREDIT_REPORT_IDS}), by credit id: one
   * row per seller order that earned some. An order without cashback, or of another Market, has no
   * rows.
   */
  cashbackOfOrders(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly CreditReportRow[], CreditReportFailure>>;

  /**
   * The referral rewards (the referrer's and the new customer's) of the credit ids (1 to
   * {@link MAX_CREDIT_REPORT_IDS}), by credit id. A cashback, an unknown id, or one of another
   * Market is absent.
   */
  referralCredits(
    context: CallContext,
    request: { readonly creditIds: readonly Id<'PromotionCredit'>[] },
  ): Promise<Result<readonly CreditReportRow[], CreditReportFailure>>;

  /**
   * The referral rewards given in the window, by credit id after `after`, at most `limit` (1 to
   * {@link MAX_CREDIT_REPORT_PAGE}). The window is of the day given: a reward that failed later is
   * still answered in the window it was given in.
   */
  referralCreditsGiven(
    context: CallContext,
    request: {
      readonly window: CreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<CreditReportPage, CreditReportFailure>>;

  /**
   * The orders with a discount that were paid in the window, or cancelled in it after they were
   * paid, by order id after `after`, at most `limit` (1 to {@link MAX_DISCOUNTED_ORDERS_PAGE}).
   * Rule `system`, for reporting's discount uses.
   */
  discountedOrders(
    context: CallContext,
    request: {
      readonly window: CreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<DiscountedOrdersPage, CreditReportFailure>>;

  /**
   * Every discount each requested order took (1 to {@link MAX_CREDIT_REPORT_IDS} ids), by order id
   * and key. An order not paid, without a discount, or of another Market has none. Rule `system`.
   */
  discountUsesOfOrders(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly OrderDiscountUse[], CreditReportFailure>>;

  /**
   * The discounts running now, at most `limit`, those of `rankedKeys` first and in that order (the
   * caller ranks them by its own sales). Keys as {@link discountCost}, a platform admin.
   */
  runningDiscounts(
    context: CallContext,
    request: { readonly rankedKeys: readonly string[]; readonly limit: number },
  ): Promise<Result<RunningDiscounts, DiscountCostFailure>>;

  /**
   * Which of these discount keys (at most {@link MAX_RANKED_DISCOUNTS}) are promotions used with a
   * code or a coupon, and how. A key that is not is absent. Keys as {@link discountCost}.
   */
  codePromotions(
    context: CallContext,
    request: { readonly keys: readonly string[] },
  ): Promise<Result<ReadonlyMap<string, PromotionCodeKind>, DiscountCostFailure>>;

  /**
   * How the platform's coupons are doing: what ended unused in the window, what is ready now, and
   * the uses of apology coupons. The window and the keys as {@link discountCost}.
   */
  couponFigures(
    context: CallContext,
    request: DiscountCostRequest,
  ): Promise<Result<CouponFigures, DiscountCostFailure>>;

  /**
   * The invites of friends in the window, what they brought and cost, and those held now. The window
   * and the keys as {@link discountCost}, and `promotions.referral.view`.
   */
  referralFigures(
    context: CallContext,
    request: DiscountCostRequest,
  ): Promise<Result<ReferralFigures, DiscountCostFailure>>;

  /**
   * The seller promotions waiting for a review, for the admin work queue. Key
   * `promotions.promotion.manage`, platform admins only. None while promotions are off.
   */
  reviewsToDecide(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /**
   * The buyer referrals held for an admin, for the admin work queue. Key `promotions.referral.view`,
   * platform admins only. None while promotions are off.
   */
  referralsToReview(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /**
   * The running discounts that used {@link BUDGET_WARNING_PERCENT}% of their budget or more, the
   * first-order discount against this month's. The same key; nothing here has a deadline or an
   * entry time.
   */
  budgetsNearLimit(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /**
   * The platform's live promotions and coupon codes that start or end in the window, for the
   * dashboard's "Next 7 days". Key `promotions.promotion.view`, platform admins only. None while
   * promotions are off; none in test mode.
   */
  promotionsAhead(
    context: CallContext,
    query: ComingUpQuery,
  ): Promise<Result<ComingUp<PromotionAhead>, AccessDenied>>;
}

/**
 * Nest token of the {@link PromotionsReportingFacade}, provided and exported by
 * `PromotionsModule`.
 */
export const PROMOTIONS_REPORTING_FACADE = Symbol('PROMOTIONS_REPORTING_FACADE');
