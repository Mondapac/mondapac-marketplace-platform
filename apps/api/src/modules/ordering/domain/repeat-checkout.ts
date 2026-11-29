import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { OrderState } from './order';

/** A cart line as the repeat check needs it (structurally the cart's checkout line). */
export interface CartUnit {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  /** When the line came into the cart; a quantity change keeps it. */
  readonly addedAt: Temporal.Instant;
}

/**
 * The checkout key of a cart (FE-20261128-checkout-idempotency-key): what makes a checkout the
 * same attempt as an earlier one is not a token the browser keeps but the cart itself. A sell
 * unit that was in the cart when an order holding it was placed, and is still in the cart, is
 * the same purchase: the cart is cleared of an order's units only after that order is paid, so
 * a refresh, a second tab or the mobile app pressing Pay in that gap meets the same cart lines
 * with the same `addedAt`. A unit added again after the cart was cleared is a new line with a
 * later `addedAt`, so a real second purchase of the same product is never refused.
 *
 * Returns the customer's paid (confirmed) order that already holds a unit of this cart, or null.
 * Cancelled and unpaid orders never count: a declined card, an expired page or a superseded order
 * leaves the buyer free to pay again (an unpaid order whose card may still be held is stopped by
 * `cardPaymentInFlight` and Stripe's own answer, not here).
 */
export function alreadyOrdered(
  cart: readonly CartUnit[],
  paid: readonly OrderState[],
): OrderState | null {
  for (const order of paid) {
    if (order.status !== 'confirmed') continue;
    const units = new Set(order.lines.map((line) => `${line.offerId}:${line.variantId}`));
    const held = cart.some(
      (line) =>
        units.has(`${line.offerId}:${line.variantId}`) &&
        Temporal.Instant.compare(line.addedAt, order.createdAt) <= 0,
    );
    if (held) return order;
  }
  return null;
}

/**
 * Since when a paid order can hold a unit of this cart: the oldest line's `addedAt` (an order
 * placed before every line of the cart was added cannot hold one of them), or null for an empty
 * cart.
 */
export function oldestLineAddedAt(cart: readonly CartUnit[]): Temporal.Instant | null {
  let oldest: Temporal.Instant | null = null;
  for (const line of cart) {
    if (oldest === null || Temporal.Instant.compare(line.addedAt, oldest) < 0)
      oldest = line.addedAt;
  }
  return oldest;
}

/**
 * How far back a confirmed order may have been placed and still be paid for the same cart as an
 * order being confirmed now: wider than any payment window.
 */
export const SAME_CART_LOOKBACK = Temporal.Duration.from({ hours: 24 });

/**
 * The other confirmed order of the customer that already paid for a unit of `order` while `order`
 * was waiting for its payment, or null (FE-20261128, Hassan M1). Such an order was confirmed after
 * `order` was placed, so the unit was still in the cart when `order` was placed: the two are one
 * purchase paid twice (Pay in a second tab while the first tab finished the bank's check). The
 * order confirmed second is voided instead of captured. An order placed after the other one was
 * confirmed (the unit cleared and added again) is a new purchase and never matches.
 */
export function paidByAnother(
  order: OrderState,
  confirmed: readonly OrderState[],
): OrderState | null {
  const units = new Set(order.lines.map((line) => `${line.offerId}:${line.variantId}`));
  return (
    confirmed.find(
      (other) =>
        other.id !== order.id &&
        other.status === 'confirmed' &&
        other.confirmedAt !== null &&
        Temporal.Instant.compare(other.confirmedAt, order.createdAt) > 0 &&
        other.lines.some((line) => units.has(`${line.offerId}:${line.variantId}`)),
    ) ?? null
  );
}
