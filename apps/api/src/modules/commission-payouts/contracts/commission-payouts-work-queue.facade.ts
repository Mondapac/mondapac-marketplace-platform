import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';

/** A window of instants, `from` included and `to` excluded (the dashboard's range of Market days). */
export interface DisputesOpenedQuery {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** Aborts when the dashboard stops waiting; the count answers `access.unavailable`. */
  readonly signal: AbortSignal;
}

/** The chargebacks opened in the window (Stripe inquiries left out). */
export interface DisputesOpened {
  readonly count: number;
}

/** How far back the dashboard's "Paid" looks: this many times 24 hours. */
export const PAID_WITHIN_DAYS = 7;

/** What the dashboard asks for (one Clock read for the whole answer). */
export interface MoneyToSellersQuery {
  readonly now: Temporal.Instant;
  /** Aborts when the dashboard stops waiting; the read answers `access.unavailable`. */
  readonly signal: AbortSignal;
}

/**
 * The money going to sellers (dashboard plan PR 3), totals over the Market in its own currency,
 * minor units. What waits for an approval or is on hold is not here: it is on the work queue.
 */
export interface MoneyToSellers {
  readonly currency: string;
  /** The payouts the admin Payouts list shows under Sending: approved or sent, not arrived yet. */
  readonly onItsWay: { readonly amount: bigint; readonly payouts: number };
  /** The payouts that arrived since {@link paidSince}. */
  readonly paid: { readonly amount: bigint; readonly payouts: number };
  /** {@link PAID_WITHIN_DAYS} days before `now`. */
  readonly paidSince: Temporal.Instant;
  /**
   * The next payout slot of any shop, its Market day, and how many shops have a slot on the rest of
   * that day. Its amount is not known before the run, nor whether each shop will have money to be
   * paid. A shop held back now, looked at again every hour, is not counted. Null when no slot is
   * known.
   */
  readonly nextRun: {
    readonly at: Temporal.Instant;
    readonly day: Temporal.PlainDate;
    readonly shops: number;
  } | null;
}

/**
 * The commission-payouts queues of the dashboards' work queues (dashboards upgrade, phase 1). Each
 * method runs one use case with the caller's `CallContext` unchanged (the key of each is on its use
 * case): platform admins only, except the seller tasks. Not exposed over HTTP; the dashboard module composes them.
 */
export interface CommissionPayoutsWorkQueueFacade {
  /** The payouts that failed within the last 7 days. */
  failedPayouts(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /** The open differences of the money checks: our books and Stripe, or two of our books, disagree. */
  moneyDifferences(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /** The payouts waiting for an admin's approval; nothing is sent until one approves. */
  payoutsToApprove(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /** The active payout holds. */
  payoutHolds(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /** The disputes that need a response within 24 hours or are past their deadline. */
  disputesDue(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /**
   * The chargebacks opened in a window (dashboards v2: the dispute rate of the supply and health
   * card). A count only. Key `commission-payouts.dispute.view`, platform admins only.
   */
  disputesOpened(
    context: CallContext,
    query: DisputesOpenedQuery,
  ): Promise<Result<DisputesOpened, AccessDenied>>;

  /**
   * The money on its way, the next payout run and what was paid lately (the dashboard's Money to
   * sellers). Totals only. Key `commission-payouts.payout.view`, platform admins only.
   */
  moneyToSellers(
    context: CallContext,
    query: MoneyToSellersQuery,
  ): Promise<Result<MoneyToSellers, AccessDenied>>;

  // The seller tasks: rule `commission-payouts.earnings.view`, the session's own seller.

  /** The disputes on the session seller's own orders that need a response. */
  sellerDisputesNeedingReply(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;

  /** The session seller's own active payout holds. */
  sellerPayoutHolds(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;
}

/** Nest token of the {@link CommissionPayoutsWorkQueueFacade}, provided and exported by `CommissionPayoutsModule`. */
export const COMMISSION_PAYOUTS_WORK_QUEUE_FACADE = Symbol('COMMISSION_PAYOUTS_WORK_QUEUE_FACADE');
