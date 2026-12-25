import type { Temporal } from '@mondapac/shared-kernel';

// What a seller may be told about an open dispute (seller panel upgrade, PR 0.4, condition R20 of
// its review). This changes the first decision (D8: nothing but "held") on purpose and only this
// far: a reason category from a closed list of our own, and the seller's own deadline, earlier
// than the bank's. The bank's code, text and date, a provider id and buyer data stay out.

/** The only reasons a seller sees; our words, never the bank's code. */
export const SELLER_DISPUTE_REASONS = [
  'not-received',
  'not-as-described',
  'payment-not-recognised',
  'refund-not-received',
  'charged-twice',
  'other',
] as const;
export type SellerDisputeReason = (typeof SELLER_DISPUTE_REASONS)[number];

const REASON_CATEGORY: ReadonlyMap<string, SellerDisputeReason> = new Map([
  ['product_not_received', 'not-received'],
  ['product_unacceptable', 'not-as-described'],
  ['fraudulent', 'payment-not-recognised'],
  ['unrecognized', 'payment-not-recognised'],
  ['credit_not_processed', 'refund-not-received'],
  ['duplicate', 'charged-twice'],
]);

/** The category of a stored reason code; a code without one of its own is `other`, never a guess. */
export const sellerDisputeReasonOf = (reason: string): SellerDisputeReason =>
  REASON_CATEGORY.get(reason) ?? 'other';

/** How a Market and a seller's zone turn the bank's date into the seller's own. */
export interface SellerDeadlineRule {
  /** Whole days before the bank's date (Market config `sellerDisputeLeadDays`, at least 1). */
  readonly leadDays: number;
  /** The seller's IANA zone: the deadline is the end of a day there (ADR-0005). */
  readonly zone: string;
}

/**
 * The seller's deadline: the last second of the day, in the seller's zone, `leadDays` before the
 * day the bank's date falls on. Always earlier than the bank's date, and never its time of day.
 */
export function sellerDisputeDeadline(
  evidenceDueBy: Temporal.Instant,
  rule: SellerDeadlineRule,
): Temporal.Instant {
  return evidenceDueBy
    .toZonedDateTimeISO(rule.zone)
    .toPlainDate()
    .subtract({ days: rule.leadDays - 1 })
    .toZonedDateTime(rule.zone)
    .toInstant()
    .subtract({ seconds: 1 });
}

/**
 * The bank's dates whose seller deadline has passed at `now` are exactly those before this
 * instant, so a store can count them with one comparison: the start of the day `leadDays` after
 * today in the seller's zone.
 */
export function sellerDeadlinePassedBefore(
  now: Temporal.Instant,
  rule: SellerDeadlineRule,
): Temporal.Instant {
  return now
    .toZonedDateTimeISO(rule.zone)
    .toPlainDate()
    .add({ days: rule.leadDays })
    .toZonedDateTime(rule.zone)
    .toInstant();
}
