import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { DiscountCostTotals } from '../domain/discount-cost';
import type { ReportedCreditKind } from '../domain/events';
import type { Funding } from '../domain/promotion';

export {
  DISCOUNT_COST_KINDS,
  type DiscountCostAmounts,
  type DiscountCostByKind,
  type DiscountCostKind,
  type DiscountCostTotals,
} from '../domain/discount-cost';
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
}

/**
 * Nest token of the {@link PromotionsReportingFacade}, provided and exported by
 * `PromotionsModule`.
 */
export const PROMOTIONS_REPORTING_FACADE = Symbol('PROMOTIONS_REPORTING_FACADE');
