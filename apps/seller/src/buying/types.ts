// Answer of GET sellers/own-buying-status (apps/api own-buying-status.controller.ts): whether the
// seller's GST status keeps buyers from buying. Always `open` while the Market has the rule off.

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
  | { readonly state: 'closing'; readonly closesAt: string }
  | { readonly state: 'closed'; readonly reason: BuyingClosedReason };

export function buyingNoticeOf(body: unknown): BuyingNoticeView | null {
  if (typeof body !== 'object' || body === null) return null;
  const { state, reason, closesAt } = body as Record<string, unknown>;
  if (state === 'closing' && typeof closesAt === 'string' && !Number.isNaN(Date.parse(closesAt))) {
    return { state, closesAt };
  }
  const known = BUYING_CLOSED_REASONS.find((one) => one === reason);
  return state === 'closed' && known !== undefined ? { state, reason: known } : null;
}
