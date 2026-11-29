import { Temporal } from '@mondapac/shared-kernel';
import type { OrderState } from './order';

/**
 * The card brands the Market takes at launch (owner decision): Visa and Mastercard. Stripe's
 * lowercase brand names. A wallet (Apple Pay, Google Pay) shows the brand of the card behind it.
 */
export const ACCEPTED_CARD_BRANDS: readonly string[] = Object.freeze(['visa', 'mastercard']);

/** The payment method types a ConfirmationToken may carry: a card, which covers the wallets. */
export const ACCEPTED_METHOD_TYPE = 'card';

/**
 * Card payment attempts one customer account may make in one window (10 minutes, the window of
 * the `checkout-payment` counter): each attempt reserves stock and calls Stripe, so the limit is
 * small. Not a Market setting.
 */
export const PAYMENT_ATTEMPTS_PER_WINDOW = 8;

export const isAcceptedCard = (methodType: string, brand: string | null): boolean =>
  methodType === ACCEPTED_METHOD_TYPE && brand !== null && ACCEPTED_CARD_BRANDS.includes(brand);

const CONFIRMATION_TOKEN = /^ctoken_[A-Za-z0-9_]{1,200}$/;

export const isConfirmationToken = (value: unknown): value is string =>
  typeof value === 'string' && CONFIRMATION_TOKEN.test(value);

const MINOR_UNITS = /^(0|[1-9][0-9]{0,14})$/;
const CURRENCY = /^[A-Z]{3}$/;

/**
 * The total the buyer saw, if the client sends it: `{ amount: "1999", currency: "AUD" }`. It is
 * only compared with the server's own total, never used as a price. Absent is fine.
 */
export function parseExpectedTotal(
  value: unknown,
):
  | { readonly ok: true; readonly total: { amount: bigint; currency: string } | null }
  | { readonly ok: false } {
  if (value === undefined || value === null) return { ok: true, total: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { ok: false };
  const { amount, currency, ...rest } = value as Record<string, unknown>;
  if (
    Object.keys(rest).length > 0 ||
    typeof amount !== 'string' ||
    !MINOR_UNITS.test(amount) ||
    typeof currency !== 'string' ||
    !CURRENCY.test(currency)
  ) {
    return { ok: false };
  }
  return { ok: true, total: { amount: BigInt(amount), currency } };
}

/**
 * How long after its order was stored a payment may still be on its way inside the server
 * (BUG-041): the server's own calls to Stripe take up to about half a minute before it links the
 * payment to the order, and the browser may never hear the answer. A new checkout of the same
 * customer inside this window is refused, so a buyer who pressed Pay again while the first
 * payment was still running is never charged twice.
 */
export const CARD_PAYMENT_IN_FLIGHT = Temporal.Duration.from({ seconds: 60 });

/**
 * The customer's pending order whose payment may still take or hold money, or null:
 * - an order whose payment the server is still making: stored less than
 *   {@link CARD_PAYMENT_IN_FLIGHT} ago, with no PaymentIntent or Checkout session linked yet and
 *   not voided;
 * - an order whose card is authorised (the money is held and the order is being confirmed),
 *   until its payment window ends.
 * An order whose payment is linked but not authorised (a 3D Secure check failed or left, a
 * webhook still on its way) is not one: a new checkout supersedes it and stops its payment.
 */
export function cardPaymentInFlight(
  pending: readonly OrderState[],
  now: Temporal.Instant,
): OrderState | null {
  const since = now.subtract(CARD_PAYMENT_IN_FLIGHT);
  return (
    pending.find(
      (order) =>
        order.status === 'pending-payment' &&
        (order.paymentState === 'authorised'
          ? Temporal.Instant.compare(order.paymentExpiresAt, now) > 0
          : order.paymentState !== 'voided' &&
            order.stripePaymentIntentId === null &&
            order.stripeSessionId === null &&
            Temporal.Instant.compare(order.createdAt, since) > 0),
    ) ?? null
  );
}

/**
 * The customer's pending order whose card payment may hold or take money, or null: one of
 * {@link cardPaymentInFlight}, or a pending order linked to a PaymentIntent that is not voided,
 * until its payment window ends (Stripe may hold the card while its signed event is on its way,
 * or after a 3D Secure check). Wider than {@link cardPaymentInFlight} on purpose: it never starts
 * or stops a payment, it only decides that a refusal must not say "nothing has been charged"
 * (BUG-046).
 */
export function cardPaymentMayHoldMoney(
  pending: readonly OrderState[],
  now: Temporal.Instant,
): OrderState | null {
  return (
    cardPaymentInFlight(pending, now) ??
    pending.find(
      (order) =>
        order.status === 'pending-payment' &&
        order.paymentState !== 'voided' &&
        order.stripePaymentIntentId !== null &&
        Temporal.Instant.compare(order.paymentExpiresAt, now) > 0,
    ) ??
    null
  );
}

/**
 * The PaymentIntents of the customer's pending orders that no payment event has settled on the
 * order yet (not authorised, not voided), inside the order's payment window: Stripe alone knows
 * whether one holds the money (BUG-046).
 */
export function unconfirmedCardIntents(
  pending: readonly OrderState[],
  now: Temporal.Instant,
): readonly string[] {
  return pending.flatMap((order) =>
    order.status === 'pending-payment' &&
    order.paymentState === 'none' &&
    order.stripePaymentIntentId !== null &&
    Temporal.Instant.compare(order.paymentExpiresAt, now) > 0
      ? [order.stripePaymentIntentId]
      : [],
  );
}

/** Whole seconds until an in-flight order leaves the window (at least 1). */
export function secondsUntilSettled(order: OrderState, now: Temporal.Instant): number {
  const until = order.createdAt.add(CARD_PAYMENT_IN_FLIGHT);
  const ms = until.epochMilliseconds - now.epochMilliseconds;
  return Math.max(1, Math.ceil(ms / 1000));
}
