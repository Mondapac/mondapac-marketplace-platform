// Answers of the seller payout-account routes (apps/api payments/seller/payout-account).

/** The Payout account page, under Accounting in the menu. */
export const PAYOUT_ACCOUNT_PATH = '/accounting/payout-account';

export const PAYOUT_VIEW_PERMISSION = 'payments.payout-account.view';
export const PAYOUT_MANAGE_PERMISSION = 'payments.payout-account.manage';

export const STATUSES = [
  'not-connected',
  'not-started',
  'pending',
  'enabled',
  'restricted',
  'rejected',
] as const;
export type PayoutStatus = (typeof STATUSES)[number];

export const CHANGE_KINDS = [
  'initial',
  'added',
  'updated',
  'removed',
  'closed',
  'replaced',
] as const;

/** "This wasn't me" about one change. */
export interface PayoutChangeReport {
  /** `withdrawn`: the owner took it back; an admin still has to settle it. */
  readonly state: string;
  /** `seller-panel` or `support`. */
  readonly channel: string;
  readonly reportedAt: string;
  readonly withdrawnAt: string | null;
  /** Stripe's payouts went on again (after 14 days) with the report still open. */
  readonly pauseEndedAt: string | null;
  readonly resolution: string | null;
  readonly resolvedAt: string | null;
}

export interface PayoutChange {
  readonly id: string;
  readonly detectedAt: string;
  readonly kind: string;
  readonly report: PayoutChangeReport | null;
}

/** A report that is not settled yet: Mondapac sends the seller no money. */
export const isHeld = (changes: readonly PayoutChange[]): boolean =>
  changes.some(({ report }) => report !== null && report.state !== 'settled');

export interface PayoutAccount {
  readonly status: string;
  readonly ready: boolean;
  readonly requirementsDue: number;
  readonly requirementsPastDue: boolean;
  /** The signed-in Seller Owner has two-step sign-in on. */
  readonly secondFactorActive: boolean;
  /** An instant while a waiting period after a bank-account change runs. */
  readonly coolingOffUntil: string | null;
  readonly payoutsPaused: boolean;
  /**
   * The account is closed: the owner can connect a new one (`available`), or waits until our team has
   * settled a report (`under-review`). Null while there is nothing to replace.
   */
  readonly replacement: string | null;
  /** Newest first: the last 10, and older ones with an open report. */
  readonly changes: readonly PayoutChange[];
}

/** Answer of the two POST routes: the account and the one-time Stripe address. */
export interface PayoutLink extends PayoutAccount {
  readonly url: string;
}

export type StripeReturn = 'return' | 'refresh' | null;
