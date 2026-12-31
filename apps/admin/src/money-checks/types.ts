// The admin page Money checks (accounting 1.4): the answers of commission-payouts/admin/money-checks
// (apps/api commission-payouts money-check.dto.ts) and the closed word lists the panel has texts for.

export const VIEW_PERMISSION = 'commission-payouts.money-check.view';
export const CLOSE_PERMISSION = 'commission-payouts.money-check.close';
export const PAYOUT_VIEW_PERMISSION = 'commission-payouts.payout.view';

/** The checks, in the order of the page. */
export const CHECKS = [
  'buyer-payments',
  'refunds',
  'seller-transfers',
  'stripe-fees',
  'disputes',
  'seller-ledger',
  'store-credit',
  'commission-rewards',
] as const;
export type CheckName = (typeof CHECKS)[number];

/** Why a check has no answer for last night. */
export const NOT_RUN_REASONS = [
  'no-key',
  'live-mode',
  'provider-unavailable',
  'books-unavailable',
  'too-many',
  'out-of-time',
  'not-started',
] as const;

export interface CheckMoney {
  /** Minor units, as a string. */
  readonly amountMinor: string;
  readonly currency: string;
}

export interface MoneyCheck {
  readonly check: string;
  /**
   * `ran`: last night has an answer. `days-missing`: it has, but older days have none yet.
   * `not-run`: last night has none, which never reads as agreement.
   */
  readonly state: string;
  readonly reason: string | null;
  readonly lastRunAt: string | null;
  readonly daysMissing: number;
  /** Of them, too old for the check to ask for again. */
  readonly daysLost: number;
  /** The last answer named more differences than are stored. */
  readonly truncated: boolean;
  readonly openCount: number;
  /** The money of the open differences, per currency; null when there are too many to add up. */
  readonly openAmounts: readonly CheckMoney[] | null;
}

/** The states of a payment, a refund, a transfer or a payout, on either side. */
export const STATES = [
  'none',
  'pending',
  'reserved',
  'authorised',
  'captured',
  'succeeded',
  'failed',
  'voided',
  'canceled',
  'sending',
  'executed',
  'refused',
  'abandoned',
  'awaiting-approval',
  'queued',
  'approved',
  'instructing',
  'instructed',
  'paid',
  'not-sent',
  'settled-by-netting',
  'not-taken',
  'taken',
  'part-returned',
  'returned',
] as const;

export const STATUSES = ['open', 'cleared', 'closed'] as const;

/** What does not agree. */
export const KINDS = [
  'only-at-stripe',
  'only-here',
  'amount',
  'currency',
  'state',
  'account',
  'reversed',
  'market',
  'reference',
  'unreadable',
  'payout-state',
  'payout-amount',
  'payout-reversed',
  'order-paid',
  'journal-payable',
  'journal-transit',
  'journal-cash',
  'credit-postings',
  'credit-lots',
  'credit-held',
  'credit-holds-account',
  'credit-journal',
  'reward-entries',
] as const;

export const SUBJECT_TYPES = [
  'order',
  'refund',
  'payout',
  'fee',
  'dispute',
  'stripe-object',
  'seller-order',
  'wallet-account',
  'wallet-journal',
  'commission-reward',
] as const;

/** Why an admin closes a difference; a closed list, no free text. */
export const CLOSE_REASONS = [
  'books-corrected',
  'stripe-corrected',
  'money-recovered',
  'expected',
  'test-data',
] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

export interface DifferenceSide extends CheckMoney {
  readonly state: string | null;
}

export interface DifferenceRow {
  readonly differenceId: string;
  readonly check: string;
  readonly kind: string;
  readonly status: string;
  readonly subjectType: string;
  readonly subjectRef: string;
  readonly providerRef: string | null;
  readonly orderId: string | null;
  readonly seller: { readonly sellerId: string; readonly storeName: string | null } | null;
  readonly ours: DifferenceSide | null;
  readonly other: DifferenceSide | null;
  readonly amount: CheckMoney | null;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly foundAt: string;
  readonly lastFoundAt: string;
  readonly clearedAt: string | null;
  readonly closedAt: string | null;
  readonly closeReason: string | null;
  readonly actions: readonly string[];
}

export interface DifferenceDetail extends DifferenceRow {
  readonly closedBy: string | null;
  readonly closedByName: string | null;
  readonly holds: readonly {
    readonly holdId: string;
    readonly sellerId: string;
    readonly storeName: string | null;
    readonly releasedAt: string | null;
  }[];
}
