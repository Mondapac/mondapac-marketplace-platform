import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ReportChannel, ReportResolution } from '../../domain/payout-account-report';
import type { PayoutChangeRecord } from './connected-account-store';

/** "This wasn't me": who said it, and the steps that followed. Accounts are ours, never Stripe's. */
export interface PayoutAccountReport {
  readonly id: string;
  readonly changeId: string;
  readonly sellerId: string;
  readonly channel: ReportChannel;
  readonly reportedBy: string;
  readonly reportedAt: Temporal.Instant;
  readonly withdrawnAt: Temporal.Instant | null;
  /** Stripe's payouts went on again although the report was still open (after 14 days). */
  readonly pauseEndedAt: Temporal.Instant | null;
  readonly resolution: ReportResolution | null;
  readonly resolvedAt: Temporal.Instant | null;
}

/**
 * The reports of one Market (`payments.payout_account_change_reports`): one per change and channel, never deleted,
 * each step written once. Every method runs inside the caller's unit of work.
 */
export interface PayoutAccountReportStore {
  /** The seller's own change, or null (another seller's or Market's is null too). */
  changeOf(
    market: MarketContext,
    sellerId: string,
    changeId: string,
  ): Promise<PayoutChangeRecord | null>;

  /** The reports of these changes of the seller. */
  ofChanges(
    market: MarketContext,
    sellerId: string,
    changeIds: readonly string[],
  ): Promise<readonly PayoutAccountReport[]>;

  /** The seller's reports that no admin has settled, oldest first. */
  openOf(market: MarketContext, sellerId: string): Promise<readonly PayoutAccountReport[]>;

  /** Stores a report; false when the change has one already. */
  insert(
    market: MarketContext,
    report: Pick<
      PayoutAccountReport,
      'id' | 'changeId' | 'sellerId' | 'channel' | 'reportedBy' | 'reportedAt'
    >,
  ): Promise<boolean>;

  /** The owner's withdrawal, once and only while the report is open; false when it was not written. */
  withdraw(
    market: MarketContext,
    reportId: string,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** The admin's resolution, once; false when it was not written. */
  resolve(
    market: MarketContext,
    reportId: string,
    resolution: ReportResolution,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Notes that the pause ended with this report open, once; false when it was noted before. */
  notePauseEnded(market: MarketContext, reportId: string, at: Temporal.Instant): Promise<boolean>;

  /**
   * Open reports of accounts that are not closed and whose pause at Stripe ends after `now`, at the
   * latest at `until`, and of which nobody was told yet. Oldest report first.
   */
  endingSoon(
    market: MarketContext,
    now: Temporal.Instant,
    until: Temporal.Instant,
    limit: number,
  ): Promise<readonly PayoutAccountReport[]>;

  /** Notes that the admins were told the pause ends soon, once; false when it was noted before. */
  notePauseEnding(market: MarketContext, reportId: string, at: Temporal.Instant): Promise<boolean>;
}

export const PAYOUT_ACCOUNT_REPORT_STORE = Symbol('PAYOUT_ACCOUNT_REPORT_STORE');
