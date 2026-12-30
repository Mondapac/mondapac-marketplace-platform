// The Stripe events that need a person (accounting 1.5): the answers of payments/admin/stripe-events
// (apps/api payments stripe-event.dto.ts). Ids, words, counts and times only.

export const VIEW_PERMISSION = 'payments.stripe-event.view';
export const RERUN_PERMISSION = 'payments.stripe-event.rerun';

export const KINDS = ['card-payment', 'dispute', 'transfer', 'payout-account'] as const;
export type EventKind = (typeof KINDS)[number];

export const STATES = ['waiting', 'failed', 'refused', 'done'] as const;

/** How an event ended, in the worker's words. */
export const OUTCOMES = [
  'confirmed',
  'already-confirmed',
  'voided',
  'other-market',
  'cancelled',
  'ignored',
  'rejected',
  'account-updated',
  'dispute-recorded',
  'transfer-recorded',
  'failed',
] as const;

/** An event of Stripe as its Dashboard shows it. */
export const EVENT_ID = /^evt_[A-Za-z0-9_]{1,200}$/;

export interface EventRow {
  readonly eventId: string;
  readonly kind: string;
  readonly type: string;
  readonly objectId: string;
  readonly state: string;
  readonly outcome: string | null;
  readonly receivedAt: string;
  /** Tries since it was received, or since it was last run again. */
  readonly tries: number;
  readonly nextTryAt: string | null;
  readonly finishedAt: string | null;
  readonly runAgain: boolean;
  readonly actions: readonly string[];
}

export interface EventDetail extends EventRow {
  /** Newest first. */
  readonly reruns: readonly {
    readonly requestedAt: string;
    readonly requestedBy: string;
    readonly requestedByName: string | null;
  }[];
}
