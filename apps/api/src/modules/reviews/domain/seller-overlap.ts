import type { Temporal } from '@mondapac/shared-kernel';

// Fraud signals of package 5: does a buyer look like the seller they review? Two yes or no
// answers from the modules that own the data (ordering for the address, payments for the payment
// fingerprint). They only ever RAISE A SIGNAL (a code on a review or rating); they never refuse a
// review. Reviews never sees an address or a payment detail: the comparison is made where the data
// lives and only the two answers cross the facade. Only the code is stored.

export const OVERLAP_SIGNAL_CODES = ['same-address-as-seller', 'same-payment-fingerprint'] as const;
export type OverlapSignalCode = (typeof OVERLAP_SIGNAL_CODES)[number];

/**
 * What the owners say about one buyer and one seller order. `null` means that owner could not say
 * (collected order, unknown), which raises no signal; `false` is a real "no".
 */
export interface OverlapAnswers {
  readonly sameAddress: boolean | null;
  readonly samePaymentFingerprint: boolean | null;
}

/** The signal codes the answers raise, in a fixed order, each at most once. */
export function overlapSignals(answers: OverlapAnswers): readonly OverlapSignalCode[] {
  const codes: OverlapSignalCode[] = [];
  if (answers.sameAddress === true) codes.push('same-address-as-seller');
  if (answers.samePaymentFingerprint === true) codes.push('same-payment-fingerprint');
  return codes;
}

// A very short time from payment to delivery (a pickup collected within minutes, a "delivery"
// marked at once) is a common sign of a staged order. It only raises a signal.
export const FAST_DELIVERY_SIGNAL = 'delivered-too-fast';
export const FAST_DELIVERY_SECONDS = 300;

/** The fast-delivery signal when the order was delivered within five minutes of being paid. */
export function fastDeliverySignals(
  paidAt: Temporal.Instant | null | undefined,
  deliveredAt: Temporal.Instant,
): readonly string[] {
  if (paidAt === null || paidAt === undefined) return [];
  const seconds = (deliveredAt.epochMilliseconds - paidAt.epochMilliseconds) / 1000;
  return seconds >= 0 && seconds < FAST_DELIVERY_SECONDS ? [FAST_DELIVERY_SIGNAL] : [];
}

// Many accounts writing their first review or rating ever for one seller inside a day looks like
// a bought or organised wave. At least this many other first-time reviewers in the window raise
// the signal on the next review, which is then held for a moderator.
export const BURST_SIGNAL = 'burst-of-new-reviewers';
export const BURST_WINDOW_HOURS = 24;
export const BURST_MIN_ACCOUNTS = 20;
