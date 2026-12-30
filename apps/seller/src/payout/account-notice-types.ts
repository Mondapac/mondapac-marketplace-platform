// Answer of GET sellers/own-payout-account-case (apps/api payout-account-case.controller.ts): until when
// the payout account has to be ready, and whether new sales stop then or have stopped.

export const PAYOUT_ACCOUNT_CASE_PATH = 'sellers/own-payout-account-case';

export interface PayoutAccountAsked {
  readonly state: 'asked' | 'stopped';
  /** The last day starts less than a day before this moment, in `timeZone`. */
  readonly dueAt: string;
  readonly timeZone: string;
  /** Sales stop when the account is not ready in time. */
  readonly stops: boolean;
  readonly pastDue: boolean;
  /** A person reviews the case, and payouts are held. */
  readonly inReview: boolean;
}

/** What is asked; null when nothing is, while Stripe checks, and for an answer this page does not know. */
export function payoutAccountAskedOf(body: unknown): PayoutAccountAsked | null {
  if (typeof body !== 'object' || body === null) return null;
  const { state, details } = body as Record<string, unknown>;
  if ((state !== 'asked' && state !== 'stopped') || typeof details !== 'object' || !details) {
    return null;
  }
  const { dueAt, timeZone, stops, pastDue, reviewSince } = details as Record<string, unknown>;
  if (
    typeof dueAt !== 'string' ||
    Number.isNaN(Date.parse(dueAt)) ||
    typeof timeZone !== 'string'
  ) {
    return null;
  }
  return {
    ...{ state, dueAt, timeZone, stops: stops === true, pastDue: pastDue === true },
    inReview: typeof reviewSince === 'string',
  };
}
