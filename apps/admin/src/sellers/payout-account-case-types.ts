// Answer of GET sellers/admin/:sellerId/payout-account-case (apps/api payout-account-case.controller.ts):
// what follows when the seller has paid orders and no payout account. No bank or Stripe detail.

export const payoutAccountCasePath = (sellerId: string): string =>
  `sellers/admin/${sellerId}/payout-account-case`;

export interface PayoutAccountCase {
  /** `checking`: Stripe checks what the seller gave. `stopped`: buyers cannot buy from the seller. */
  readonly state: 'none' | 'asked' | 'checking' | 'stopped';
  readonly details: {
    readonly openedAt: string;
    /** The start of the day after the last day to finish the account, in `timeZone`. */
    readonly dueAt: string;
    readonly timeZone: string;
    readonly stops: boolean;
    readonly pastDue: boolean;
    /** The owner was emailed; sales never stop before that. */
    readonly told: boolean;
    readonly reviewSince: string | null;
    /** The start of the review; null where nothing stops. */
    readonly reviewAt: string | null;
  } | null;
}
