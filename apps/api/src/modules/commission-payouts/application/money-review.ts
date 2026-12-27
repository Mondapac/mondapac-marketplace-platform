import { isPayoutSetting, type PayoutSetting } from '../domain/payout-settings';

// Admin Inbox › System requests, area money: a seller's own commission rate and payout terms are reviewed
// after the decision (owner decision of 15 Nov 2026). A rejected or withdrawn change is taken back by the
// reverters in money-reverters.ts.

/** The review area of commission-payouts' changes. */
export const MONEY_REVIEW_AREA = 'money';
/** A seller's own commission rate; values `{ rateBps: number | null }` (null = the Market rate). */
export const COMMISSION_RATE_SUBJECT_KIND = 'commission-payouts.commission-rate';
/**
 * One payout term of one seller (subject `<seller id>:<setting>`); values {@link ReviewedSetting}, and in
 * `after` also its start and version. A request opened before the terms had dates carries other values.
 */
export const PAYOUT_TERMS_SUBJECT_KIND = 'commission-payouts.payout-terms';

/** One seller's setting as a reviewer sees it; a null number: the Market's value. */
export type ReviewedSetting = {
  readonly setting: PayoutSetting;
  readonly number: number | null;
  /** What a smallest payout is counted in. */
  readonly currency: string;
};

export const reviewedSetting = (
  setting: PayoutSetting,
  number: number | null,
  currency: string,
): ReviewedSetting => ({ setting, number, currency });

/** The values of a request read back; null: not of this form. */
export function readReviewedSetting(value: Readonly<Record<string, unknown>>) {
  const { setting, number, id } = value;
  if (!isPayoutSetting(setting) || (number !== null && typeof number !== 'number')) return null;
  return { setting, number, versionId: typeof id === 'string' ? id : null };
}
