import type { Id, Temporal } from '@mondapac/shared-kernel';

// The admin page Stripe events (accounting 1.5): the words of its list.

/** What an event is about. */
export const STRIPE_EVENT_KINDS = [
  'card-payment',
  'dispute',
  'transfer',
  'payout-account',
] as const;
export type StripeEventKind = (typeof STRIPE_EVENT_KINDS)[number];

/** The Stripe types of each kind start with one of these. */
export const STRIPE_EVENT_TYPE_PREFIXES: Readonly<Record<StripeEventKind, readonly string[]>> = {
  // `checkout.session.`: the hosted payment page, removed; an old row may still be there.
  'card-payment': ['payment_intent.', 'checkout.session.'],
  dispute: ['charge.dispute.'],
  transfer: ['transfer.'],
  'payout-account': ['account.', 'capability.', 'balance_settings.'],
};

export function kindOfEvent(type: string): StripeEventKind {
  const found = STRIPE_EVENT_KINDS.find((kind) =>
    STRIPE_EVENT_TYPE_PREFIXES[kind].some((prefix) => type.startsWith(prefix)),
  );
  if (found === undefined) throw new Error('payments: a stored Stripe event of an unknown type');
  return found;
}

/**
 * Waiting: not applied yet. Failed: given up after the last try, or stopped by a rule of ours.
 * Refused: what Stripe answered does not fit this Market or the order. Done: applied, or nothing
 * was to be done.
 */
export const STRIPE_EVENT_STATES = ['waiting', 'failed', 'refused', 'done'] as const;
export type StripeEventState = (typeof STRIPE_EVENT_STATES)[number];

export const stateOfEvent = (outcome: string | null): StripeEventState =>
  outcome === null
    ? 'waiting'
    : outcome === 'failed'
      ? 'failed'
      : outcome === 'rejected'
        ? 'refused'
        : 'done';

/**
 * Needs attention is the dashboard's queue: failed in the last seven days, or waiting for over an
 * hour. Run again: every event an admin put back in the queue, whatever its state is now. There is
 * no view of all events: the table keeps every event Stripe ever sent.
 */
export const STRIPE_EVENT_VIEWS = ['attention', 'failed', 'waiting', 'refused', 'rerun'] as const;
export type StripeEventView = (typeof STRIPE_EVENT_VIEWS)[number];

export const STRIPE_EVENT_SORT_KEYS = ['received'] as const;
export interface StripeEventSort {
  readonly key: (typeof STRIPE_EVENT_SORT_KEYS)[number];
  readonly direction: 'asc' | 'desc';
}

/** The optional columns of the export, in the panel's words. */
export const STRIPE_EVENT_EXPORT_COLUMNS = ['type', 'object', 'next-try', 'finished'] as const;
export type StripeEventExportColumn = (typeof STRIPE_EVENT_EXPORT_COLUMNS)[number];

export type StripeEventRowAction = 'open' | 'rerun';

export const STRIPE_EVENT_ID = /^evt_[A-Za-z0-9_]{1,200}$/;
/** An event id, or the id of what the event is about; exact. */
export const STRIPE_EVENT_REFERENCE = /^(evt|pi|cs|dp|du|tr|acct)_[A-Za-z0-9_]{1,200}$/;

export interface StripeEventFilter {
  readonly view: StripeEventView;
  readonly kind: StripeEventKind | null;
  readonly reference: string | null;
  /** Received at or after `from`, before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
}

export interface StripeEventCursor {
  readonly receivedAt: Temporal.Instant;
  readonly eventId: string;
}

/** A stored event as the admin pages show it: ids, times and words only. */
export interface ListedStripeEvent {
  readonly eventId: string;
  readonly type: string;
  readonly objectId: string;
  readonly receivedAt: Temporal.Instant;
  /** Attempts started, over every round. */
  readonly attempts: number;
  /** `attempts` when it was last put back in the queue; 0 when it never was. */
  readonly attemptsBase: number;
  readonly nextAttemptAt: Temporal.Instant;
  readonly processedAt: Temporal.Instant | null;
  readonly outcome: string | null;
}

/** An admin put the event back in the queue. */
export interface StripeEventRerun {
  readonly id: Id<'StripeEventRerun'>;
  readonly eventId: string;
  readonly attemptsBefore: number;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
}
