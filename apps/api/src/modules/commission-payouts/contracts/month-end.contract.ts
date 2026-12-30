import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most sellers, and the most payout movements, one month answers; more is refused, never cut. */
export const MAX_MONTH_END_ROWS = 50_000;

export type MonthEndFailure = AccessDenied | { readonly code: 'validation.failed' | 'too-large' };

/** One kind of a seller's ledger, every kind there is. Signed: a credit of the seller is above 0. */
export interface MonthEndLedgerRow {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly kind: string;
  /** Recorded before the window, and in it. */
  readonly before: bigint;
  readonly month: bigint;
  /** The rows recorded in the window. */
  readonly entries: number;
}

/** What payouts did to the money: `paid` left the platform, `onItsWay` was sent and is not there yet. */
export interface MonthEndPayoutMoney {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly paid: bigint;
  readonly onItsWay: bigint;
}

/** One posting of the payout journal in the window. */
export interface MonthEndPayoutRow extends MonthEndPayoutMoney {
  readonly payoutId: Id<'Payout'>;
  readonly kind: string;
  readonly postedAt: Temporal.Instant;
}

/**
 * The seller side of a month's books. A seller's balance at an instant is its ledger less what was paid and
 * what is on its way: the receivable of the payout journal is not in it, as refunds and disputes are in the
 * ledger already.
 */
export interface MonthEndSellerBooks {
  readonly ledger: readonly MonthEndLedgerRow[];
  readonly payouts: readonly MonthEndPayoutRow[];
  /** The payouts before the window. */
  readonly paidBefore: readonly MonthEndPayoutMoney[];
  /** Both books up to the end of the window, by a read of their own: what the parts must add up to. */
  readonly closing: readonly (MonthEndPayoutMoney & { readonly ledger: bigint })[];
}

/** The last answer of a check about one day; the last look at it when it never had one. */
export interface MonthEndCheckRow {
  readonly check: string;
  /** `YYYY-MM-DD`, in the Market's zone. */
  readonly day: string;
  readonly state: 'match' | 'differences' | 'not-run';
  readonly compared: number | null;
  readonly found: number | null;
}

export interface MonthEndChecks {
  /** Every check there is, also one without a row. */
  readonly names: readonly string[];
  readonly rows: readonly MonthEndCheckRow[];
  /** The sellers a difference that nobody closed is about. */
  readonly sellersWithOpenDifferences: readonly Id<'Seller'>[];
}

/**
 * What reporting's month end package reads of the seller ledger, the payouts and the money checks
 * (accounting 3.2). Rule `system`: only its worker asks. Ids and money, no order and no name.
 */
export interface CommissionPayoutsMonthEndFacade {
  /** The books of `[from, to)`, by when a row was recorded. */
  sellerBooks(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<Result<MonthEndSellerBooks, MonthEndFailure>>;

  /** The checks of the days `firstDay` to `lastDay`, both included. */
  checks(
    context: CallContext,
    days: { readonly firstDay: string; readonly lastDay: string },
  ): Promise<Result<MonthEndChecks, MonthEndFailure>>;
}

export const COMMISSION_PAYOUTS_MONTH_END_FACADE = Symbol('COMMISSION_PAYOUTS_MONTH_END_FACADE');
