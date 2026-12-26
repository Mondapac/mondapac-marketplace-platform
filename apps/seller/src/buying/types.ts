// Answer of GET sellers/own-buying-status (apps/api own-buying-status.controller.ts): whether the
// seller's GST status keeps buyers from buying (never while the Market has the rule off), or only
// needs the seller because the business register shows another one.

export const BUYING_STATUS_PATH = 'sellers/own-buying-status';

export const BUYING_CLOSED_REASONS = [
  'no-answer',
  'not-settled',
  'difference-overdue',
  'not-registered',
] as const;
export type BuyingClosedReason = (typeof BUYING_CLOSED_REASONS)[number];

/** What the notice shows; null for a store that is open, and for an answer this page does not know. */
export type BuyingNoticeView =
  | {
      readonly state: 'warning';
      readonly settleBy: string;
      readonly overdue: boolean;
      /** Buying closes at `settleBy`. */
      readonly closes: boolean;
    }
  | { readonly state: 'closed'; readonly reason: BuyingClosedReason };

export function buyingNoticeOf(body: unknown): BuyingNoticeView | null {
  if (typeof body !== 'object' || body === null) return null;
  const { state, reason, settleBy, overdue, closes } = body as Record<string, unknown>;
  if (state === 'warning' && typeof settleBy === 'string' && !Number.isNaN(Date.parse(settleBy))) {
    return { state, settleBy, overdue: overdue === true, closes: closes === true };
  }
  const known = BUYING_CLOSED_REASONS.find((one) => one === reason);
  return state === 'closed' && known !== undefined ? { state, reason: known } : null;
}
