import type { Id, MarketId, Temporal } from '@mondapac/shared-kernel';
import { FOOD_FACTS_HASH } from './diet-review';

/**
 * A buyer's "Report a mistake" on a product's diet and allergen facts (diet and allergen plan
 * section 8, DA2 part 4). A signed-in buyer reports the facts the product shows now, with one
 * reason code from a closed list (no free text: nothing a buyer types reaches the admin, the seller
 * or a log). The report puts the facts in the Diet review queue with the reason `buyer-report`: it
 * joins the open row of the same facts or opens one, also for facts an admin approved before, so
 * the permissive facts ("free from", the complete statement, diet labels) hide until an admin looks
 * again. Hiding a permissive fact is always the safe side for an allergic buyer, so one report is
 * enough; the daily cap per account bounds a script.
 */

/** Why a buyer reports: codes only, the admin sees how many of each. */
export const DIET_REPORT_REASONS = [
  'allergen-not-listed',
  'allergen-listed-wrongly',
  'diet-label-wrong',
  'nutrition-wrong',
  'ingredients-wrong',
  'other',
] as const;
export type DietReportReason = (typeof DIET_REPORT_REASONS)[number];

/**
 * Reports one account may make in 24 hours (as reviews' buyer reports). A constant until a Market
 * needs another number (FE-20261220-diet-report-daily-cap-setting). Best-effort: the count and
 * the insert are two steps, so parallel requests can pass it by a few (Hassan, PR 2008).
 */
export const DIET_REPORTS_PER_DAY = 20;
export const DIET_REPORT_WINDOW_HOURS = 24;

/**
 * How long a report is kept (owner decision 2026-12-20, FE-20261220-diet-report-retention-erasure):
 * the purge job deletes a report two years after it was made. Account erasure does not wait: it
 * removes the account id from the account's reports at once and keeps the reason codes, so the
 * product's history stays without the buyer.
 */
// The table's guard holds the same period (migration 20261220150000): change both in a new
// migration (catalog-diet-reports.db-spec.ts pins them together).
export const DIET_REPORT_RETENTION_YEARS = 2;

/**
 * The abuse signal (FE-20261220-diet-report-abuse-signal): an account that made at least this many
 * reports in the last {@link FREQUENT_REPORTER_WINDOW_DAYS} days counts as a frequent reporter in
 * the admin's view of a row. The admin sees how many of a row's reports came from such accounts,
 * never which accounts.
 */
export const FREQUENT_REPORTER_REPORTS = 10;
export const FREQUENT_REPORTER_WINDOW_DAYS = 7;

export function isDietReportReason(value: unknown): value is DietReportReason {
  return (DIET_REPORT_REASONS as readonly unknown[]).includes(value);
}

/**
 * One stored report. The row never changes, with two exceptions the table's guard allows: account
 * erasure removes its account id, and the purge deletes it after {@link DIET_REPORT_RETENTION_YEARS}.
 */
export interface DietReport {
  readonly id: Id<'DietReport'>;
  readonly marketId: MarketId;
  readonly productId: Id<'Product'>;
  /** The fingerprint of the facts the buyer saw (the product's current published facts). */
  readonly factsHash: string;
  readonly accountId: Id<'Account'>;
  readonly reason: DietReportReason;
  /** The Diet review row the report joined or opened. */
  readonly reviewId: Id<'DietReview'>;
  /**
   * True when the report opened a row of facts an admin had approved (the abuse signal: an approved
   * set of facts hides again because of this report).
   */
  readonly reopenedApproval: boolean;
  readonly reportedAt: Temporal.Instant;
}

/** A well-formed report (the table's CHECKs, as a guard before the insert). */
export function validDietReport(report: DietReport): boolean {
  return FOOD_FACTS_HASH.test(report.factsHash) && isDietReportReason(report.reason);
}

/** The buyer reports of a Diet review row, as the admin sees them: how many, per reason. */
export interface DietReportSummary {
  readonly count: number;
  readonly reasons: Readonly<Partial<Record<DietReportReason, number>>>;
  /** A report of this row reopened facts an admin had approved. */
  readonly reopenedApproval: boolean;
  /**
   * How many of the row's reports came from accounts that report a lot now (at least
   * {@link FREQUENT_REPORTER_REPORTS} reports in the last {@link FREQUENT_REPORTER_WINDOW_DAYS}
   * days). Erased accounts never count.
   */
  readonly frequentReporters: number;
}

/** The summary of a row without reports. */
export const NO_DIET_REPORTS: DietReportSummary = {
  count: 0,
  reasons: {},
  reopenedApproval: false,
  frequentReporters: 0,
};
