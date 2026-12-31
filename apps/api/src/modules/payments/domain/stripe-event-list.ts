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
 * Needs attention is the dashboard's queue: failed in the last seven days, waiting for over an hour,
 * or a refused card payment that no admin has reviewed ({@link needsReview}). Run again: every event an admin put back in the queue, whatever its state is now. There is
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

export type StripeEventRowAction = 'open' | 'rerun' | 'review';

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
  /** When an admin reviewed it; null when none has. */
  readonly reviewedAt: Temporal.Instant | null;
}

/**
 * A refused card payment: the buyer's card may be charged with no order for it, and nothing else
 * tells an admin. It stays in Needs attention, however old, until an admin has reviewed it.
 */
export const needsReview = (
  event: Pick<ListedStripeEvent, 'type' | 'outcome' | 'reviewedAt'>,
): boolean =>
  event.outcome === 'rejected' &&
  event.reviewedAt === null &&
  kindOfEvent(event.type) === 'card-payment';

/** An admin put the event back in the queue. */
export interface StripeEventRerun {
  readonly id: Id<'StripeEventRerun'>;
  readonly eventId: string;
  readonly attemptsBefore: number;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
}

/** An admin looked at a refused card payment and wrote down what they found. */
export interface StripeEventReview {
  readonly id: Id<'StripeEventReview'>;
  readonly eventId: string;
  readonly note: string;
  readonly reviewedBy: Id<'Account'>;
  readonly reviewedAt: Temporal.Instant;
}

export const REVIEW_NOTE_MAX_LENGTH = 500;

/** The check digit of a card number (Luhn). */
function passesCardCheck(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits[digits.length - 1 - index]);
    const twice = digit * 2;
    sum += index % 2 === 0 ? digit : twice > 9 ? twice - 9 : twice;
  }
  return sum % 10 === 0;
}

/**
 * Whether neighbouring groups of digits make a card number: 13 to 19 digits that pass its check, in
 * any script, also with an expiry date or a security code beside them. One long number is judged
 * whole, or many harmless references would be refused.
 */
function holdsCardNumber(note: string): boolean {
  const plain = note
    .normalize('NFKC')
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) & 0xf));
  // Between two groups of one number: up to three spaces, line breaks, dots, slashes or dashes.
  for (const [run] of plain.matchAll(/\d+(?:[\s./\p{Pd}\u200c]{1,3}\d+)*/gu)) {
    const groups = run.match(/\d+/g) ?? [];
    for (let first = 0; first < groups.length; first += 1) {
      let digits = '';
      for (let next = first; next < groups.length && digits.length < 19; next += 1) {
        digits += groups[next];
        if (digits.length >= 13 && digits.length <= 19 && passesCardCheck(digits)) return true;
      }
    }
  }
  return false;
}

// Control characters but tab and line break, and those that change the direction or hide text.
const HIDDEN =
  /(?![\t\n])\p{Cc}|[\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/u;

/** The note, trimmed and with plain line breaks, or why it is refused. */
export function parseReviewNote(
  value: unknown,
):
  | { readonly note: string }
  | { readonly code: 'type' | 'required' | 'too-long' | 'format' | 'card-number' } {
  if (typeof value !== 'string') return { code: value === undefined ? 'required' : 'type' };
  const note = value.replace(/\r\n?/g, '\n').trim();
  if (note === '') return { code: 'required' };
  if (Array.from(note).length > REVIEW_NOTE_MAX_LENGTH) return { code: 'too-long' };
  if (HIDDEN.test(note)) return { code: 'format' };
  // A note is kept for good, so a card number never gets in.
  return holdsCardNumber(note) ? { code: 'card-number' } : { note };
}
