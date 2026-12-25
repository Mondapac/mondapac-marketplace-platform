import type { Result, Temporal } from '@mondapac/shared-kernel';

export type ReadFailure =
  /** Stripe could not be reached or answered with a server error: try again later. */
  | { readonly code: 'payment.provider-unavailable' }
  /** Stripe refused the read (unknown object, wrong key): it will not succeed on a retry. */
  | { readonly code: 'payment.provider-rejected' };

/** What payments needs of a PaymentIntent made by the card payment on the MondaPac page. */
export interface PaymentIntentSnapshot {
  readonly id: string;
  readonly livemode: boolean;
  /** requires_capture (held), requires_payment_method (failed), canceled, ... */
  readonly status: string;
  /** Lowercase ISO 4217, as Stripe sends it. */
  readonly currency: string;
  readonly amountCapturable: bigint;
  /** What was captured: more than zero once a confirm took the money (status `succeeded`). */
  readonly amountReceived: bigint;
  readonly metadataOrderId: string | null;
  readonly metadataMarketId: string | null;
  /** `card-intent` on every PaymentIntent of that flow. */
  readonly metadataPaymentFlow: string | null;
  /** The payment method the PaymentIntent holds now (null when none): its type and card brand. */
  readonly paymentMethodType: string | null;
  readonly cardBrand: string | null;
  /**
   * Stripe's fingerprint of the card number: equal for two payments with one card. Compared in
   * memory only; never stored, logged or passed on.
   */
  readonly cardFingerprint: string | null;
  /** The card was used through a wallet (Apple Pay, Google Pay), whose number is not the card's. */
  readonly cardIsWallet: boolean;
}

/** The fee Stripe took on one balance transaction, as Stripe states it. */
export interface BalanceTransactionFee {
  /** txn_... */
  readonly ref: string;
  /** Minor units, never negative, the tax included. */
  readonly amount: bigint;
  /** The tax Stripe lists inside the fee; null when it lists none. */
  readonly tax: bigint | null;
  /** Lowercase ISO 4217 of the Stripe balance. */
  readonly currency: string;
  readonly createdAt: Temporal.Instant;
}

/** The processing fee of a card payment, from its captured charge's balance transaction. */
export interface PaymentFeeSnapshot {
  readonly id: string;
  readonly livemode: boolean;
  readonly metadataOrderId: string | null;
  readonly metadataMarketId: string | null;
  /** Null while nothing is captured or Stripe has not made the balance transaction yet. */
  readonly fee: BalanceTransactionFee | null;
}

/** Reads a PaymentIntent from Stripe; the webhook payload is never trusted. */
export interface StripeIntentReader {
  readPaymentIntent(intentId: string): Promise<Result<PaymentIntentSnapshot, ReadFailure>>;
  /** A fee that cannot be understood is `payment.provider-rejected`, never a guess. */
  readPaymentFee(intentId: string): Promise<Result<PaymentFeeSnapshot, ReadFailure>>;
}

export const STRIPE_INTENT_READER = Symbol('STRIPE_INTENT_READER');
