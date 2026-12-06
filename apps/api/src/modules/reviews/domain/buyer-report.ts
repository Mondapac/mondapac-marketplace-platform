import { SELLER_REPORT_REASONS } from './seller-reply';
import type { Validated } from './rules';

// The pure rules of a buyer's report of a review (reviews v2 phase 3, design section 4.4). A
// signed-in buyer reports a published review with a reason from a closed list (never free text).
// The review is never hidden by reports: it goes to the Reported tab of the admin queue once the
// Market's number of buyers has reported it. A store's report goes there at once (package 4a).

export const BUYER_REPORT_REASONS = [
  'personal-information',
  'abusive',
  'irrelevant',
  'fake',
] as const;
export type BuyerReportReason = (typeof BUYER_REPORT_REASONS)[number];

/** Every reason code a report row may carry: the store's and the buyer's lists together. */
export const REPORT_REASONS = [
  ...SELLER_REPORT_REASONS,
  ...BUYER_REPORT_REASONS.filter(
    (reason) => !(SELLER_REPORT_REASONS as readonly string[]).includes(reason),
  ),
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * A report row's state. `waiting`: a buyer's report of a review that fewer buyers than the
 * Market's number have reported (not in the queue yet). `open`: in the Reported tab. `dismissed`
 * and `actioned`: a moderator closed it.
 */
export const REPORT_STATUSES = ['waiting', 'open', 'dismissed', 'actioned'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** The reason as the buyer sends it: one of the reasons the Market offers today. */
export function validateBuyerReportReason(
  input: unknown,
  offered: readonly BuyerReportReason[],
): Validated<BuyerReportReason> {
  const reason =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>).reasonCode
      : undefined;
  return typeof reason === 'string' && (offered as readonly string[]).includes(reason)
    ? { ok: true, value: reason as BuyerReportReason }
    : { ok: false, error: [{ path: 'reasonCode', code: 'unknown' }] };
}

/**
 * Where a new buyer report goes. A review already in the Reported tab (an open report) takes it
 * as open. Otherwise it waits, unless it is the report that brings the waiting buyers (this one
 * included) to the Market's number: then every waiting report of the review opens together.
 */
export function buyerReportPlacement(state: {
  readonly openReports: number;
  /** Waiting reports of the review, this one included. */
  readonly waitingReports: number;
  readonly threshold: number;
}): 'open' | 'waiting' | 'escalate' {
  if (state.openReports > 0) return 'open';
  return state.waitingReports >= state.threshold ? 'escalate' : 'waiting';
}
