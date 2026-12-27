// Admin Inbox › System requests, area money: a seller's own commission rate and payout terms are reviewed
// after the decision (owner decision of 15 Nov 2026). A rejected or withdrawn change is taken back by the
// reverter in money-reverters.ts.

/** The review area of commission-payouts' changes. */
export const MONEY_REVIEW_AREA = 'money';
/**
 * A seller's own commission rate (subject: the seller's id); values `{ rateBps: number | null }`
 * (null = the Market rate), and in `after` also its start and version. A request opened before the
 * rate had dates has neither.
 */
export const COMMISSION_RATE_SUBJECT_KIND = 'commission-payouts.commission-rate';
/**
 * One payout term of one seller (subject `<seller id>:<setting>`); values the setting, its number
 * (null = the Market's value) and the currency, and in `after` also its start and version. A request
 * opened before the terms had dates carries other values.
 */
export const PAYOUT_TERMS_SUBJECT_KIND = 'commission-payouts.payout-terms';
