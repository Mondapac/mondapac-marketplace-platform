import type { Result } from '@mondapac/shared-kernel';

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
}

/** Reads a PaymentIntent from Stripe; the webhook payload is never trusted. */
export interface StripeIntentReader {
  readPaymentIntent(intentId: string): Promise<Result<PaymentIntentSnapshot, ReadFailure>>;
}

export const STRIPE_INTENT_READER = Symbol('STRIPE_INTENT_READER');
