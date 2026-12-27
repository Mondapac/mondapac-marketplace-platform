import type { Temporal } from '@mondapac/shared-kernel';

// How long a new order waits for its card payment (its `payBy`): an admin setting per Market. It
// counts for orders placed after the change only; an order keeps the `payBy` it was placed with.

/** What a Market without a change has. */
export const DEFAULT_PAYMENT_WINDOW_MINUTES = 30;
/** The bounds of the setting (and the database CHECK): time for a bank check, and no long hold. */
export const MIN_PAYMENT_WINDOW_MINUTES = 10;
export const MAX_PAYMENT_WINDOW_MINUTES = 60;

/** One change of the setting; the latest is in force. */
export interface PaymentWindow {
  readonly minutes: number;
  /** 1 for the first change, then 2, 3, ... */
  readonly version: number;
  readonly reason: string;
  readonly changedAt: Temporal.Instant;
}

export const isPaymentWindowMinutes = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= MIN_PAYMENT_WINDOW_MINUTES &&
  value <= MAX_PAYMENT_WINDOW_MINUTES;

/** What the two-step code of a change is for: these minutes, over that version. */
export const paymentWindowProofSubject = (minutes: number, version: number): string =>
  `${minutes}:${version}`;
