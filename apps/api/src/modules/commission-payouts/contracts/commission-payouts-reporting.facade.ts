import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most seller orders one ledger facts call answers; more is refused. */
export const MAX_LEDGER_REPORT_SELLER_ORDERS = 100;
/** The most rows one page of recorded ledger rows holds. */
export const MAX_LEDGER_REPORT_PAGE = 500;

/**
 * The ledger kinds reporting reads (dashboards v2, phase 1): the platform's commission and what a
 * refund gave back of it, the cashback a seller funds and what a refund returned of it, and the tax
 * on the commission and what a refund gave back of that (ADR-0073; no row of them exists yet). The
 * sale kind is not read; the shipping kinds only as {@link DeliveryCredit}, and `refund-sale` and
 * the dispute kinds only as {@link LedgerNetRevenueEntry}. Reporting records exactly
 * this list, so a kind joins it only together with reporting's own list, its CHECKs and its figures.
 * Its readiness check looks at the `commission` rows alone.
 */
export const LEDGER_REPORT_KINDS = [
  'commission',
  'refund-commission',
  'cashback-seller',
  'refund-cashback-seller',
  'commission-tax',
  'refund-commission-tax',
] as const;
export type LedgerReportKind = (typeof LEDGER_REPORT_KINDS)[number];

export type LedgerReportFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * One ledger row as reporting records it. Ids and money only: no order, line, rate, source,
 * customer or name. `amount` is never negative, the kind gives the direction, exactly as stored.
 * `baseAmount` is the commission base (goods without GST) of a `commission` or `refund-commission`
 * row, the commission a `commission-tax` or `refund-commission-tax` row applies to, and null for the
 * cashback kinds. `occurredAt` is when the fact happened (the payment, the
 * refund, the wallet credit or its return).
 */
export interface LedgerReportEntry {
  readonly entryId: Id<'LedgerEntry'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly kind: LedgerReportKind;
  readonly amount: bigint;
  readonly baseAmount: bigint | null;
  readonly currency: string;
  readonly occurredAt: Temporal.Instant;
}

/**
 * The delivery fee the ledger credited to one seller order's seller (delivery cost report, PR 1.2),
 * in minor units, never negative as stored. `credited` is the `shipping` rows, `returned` the
 * `refund-shipping` rows; what the seller still holds is `credited - returned`. For a courier
 * delivery the platform pays the fleet, so that difference was credited by mistake (orders posted
 * before the seller ledger fix of Dec 2026). The ledger cannot tell a courier order: the caller
 * asks only for those. The stored rows are never changed.
 */
export interface DeliveryCredit {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly credited: bigint;
  readonly returned: bigint;
  readonly currency: string;
}

/** The kinds Mondapac's net revenue needs besides {@link LEDGER_REPORT_KINDS} (PR 1.1). */
export const LEDGER_NET_REVENUE_KINDS = [
  'refund-sale',
  'dispute-debit',
  'dispute-reinstate',
] as const;
export type LedgerNetRevenueKind = (typeof LEDGER_NET_REVENUE_KINDS)[number];

/**
 * One row that took goods money back from a seller, or gave it back (net revenue, PR 1.1): what a
 * refund the seller bears reversed of a line (`refund-sale`), what the seller repaid of a lost
 * dispute (`dispute-debit`) and what was returned of that (`dispute-reinstate`). `amount` is never
 * negative, the kind gives the direction. A `refund-sale` is on the line's price as set: without
 * the tax where the Market's prices exclude it.
 */
export interface LedgerNetRevenueEntry {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly kind: LedgerNetRevenueKind;
  /** The order line of a `refund-sale`; null for the dispute kinds. */
  readonly orderLineId: Id<'OrderLine'> | null;
  /** The refund of a `refund-sale`, the dispute of the dispute kinds. */
  readonly sourceId: Id<'Refund'> | Id<'Dispute'>;
  readonly amount: bigint;
  readonly currency: string;
}

/** A half-open window `[from, to)` of record time; `from` null means from the first row. */
export interface LedgerReportWindow {
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant;
}

export interface LedgerReportPage {
  readonly entries: readonly LedgerReportEntry[];
  /** The entry id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/** The longest window one {@link CommissionPayoutsReportingFacade.commissionRewardCost} covers. */
export const MAX_REWARD_COST_WINDOW_DAYS = 400;

/** The commission that rewards took off the seller orders paid in a window (marketing plan PR 3.6). */
export interface CommissionRewardCost {
  /** Whether the Market lets rewards be given now (the tax answer). */
  readonly allowed: boolean;
  readonly orders: number;
  /** Seller orders that still have some of it. */
  readonly uses: number;
  /** Minor units, less everything refunds have given back to the rewards since, whenever. */
  readonly amount: bigint;
}

/**
 * What `reporting` may read of the seller ledger (dashboards v2, phase 1, PR 4). Every method is
 * rule `system`, but {@link commissionRewardCost}: only reporting's event worker and ledger backfill call it, as the Market's
 * system actor. Not exposed over HTTP. Read only.
 */
export interface CommissionPayoutsReportingFacade {
  /**
   * The rows of {@link LEDGER_REPORT_KINDS} of each requested seller order (at most
   * {@link MAX_LEDGER_REPORT_SELLER_ORDERS}), in entry id order. A seller order the ledger does
   * not hold, or of another Market, has no rows.
   */
  ledgerReportEntries(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<readonly LedgerReportEntry[], LedgerReportFailure>>;

  /**
   * The delivery fee credited and returned per requested seller order (1 to
   * {@link MAX_LEDGER_REPORT_SELLER_ORDERS}), by seller order id. One without a shipping row, or of
   * another Market, is absent.
   */
  deliveryCredits(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<readonly DeliveryCredit[], LedgerReportFailure>>;

  /**
   * The rows of {@link LEDGER_NET_REVENUE_KINDS} of each requested seller order (1 to
   * {@link MAX_LEDGER_REPORT_SELLER_ORDERS}), by seller order id. One without such a row, or of
   * another Market, has none; whether its sale and refunds were recorded at all is ordering's to
   * say, and is read first.
   */
  ledgerNetRevenueEntries(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<readonly LedgerNetRevenueEntry[], LedgerReportFailure>>;

  /**
   * The rows of {@link LEDGER_REPORT_KINDS} recorded in the window, by entry id after `after`, at
   * most `limit` (1 to {@link MAX_LEDGER_REPORT_PAGE}): the history backfill.
   */
  ledgerEntriesRecorded(
    context: CallContext,
    request: {
      readonly window: LedgerReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<LedgerReportPage, LedgerReportFailure>>;

  /**
   * The row Shop referrals of the Marketing cost card. Asked by the admin who opens the page, with
   * the key `commission-payouts.settlement.view`; totals only, no seller or order.
   */
  commissionRewardCost(
    context: CallContext,
    request: {
      /** Payment confirmations in `[from, to)`, at most {@link MAX_REWARD_COST_WINDOW_DAYS} days. */
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
      readonly currency: string;
    },
  ): Promise<Result<CommissionRewardCost, LedgerReportFailure>>;
}

/**
 * Nest token of the {@link CommissionPayoutsReportingFacade}, provided and exported by
 * `CommissionPayoutsModule`.
 */
export const COMMISSION_PAYOUTS_REPORTING_FACADE = Symbol('COMMISSION_PAYOUTS_REPORTING_FACADE');
