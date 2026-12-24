import type { Id, Temporal } from '@mondapac/shared-kernel';

// The buyer club's counted orders (membership plan v5.2 section 6): one row per delivered seller
// order, with what the buyer paid for the goods and what came back. Rows are copied from the
// orders, never incremented, so a repeated or late event changes nothing. The numbers of a plan
// (A$30, 90 days) are not here: they are data of the plan and arrive as arguments.

/**
 * Why goods were refunded, as the club cares: `fault` is a fault of the seller or the delivery
 * (damaged, wrong, never arrived); anything else is `other`.
 */
export type RefundCause = 'fault' | 'other';

/** A delivered seller order as the orders tell it. */
export interface DeliveredPurchase {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly accountId: Id<'Account'>;
  readonly deliveredAt: Temporal.Instant;
  readonly currency: string;
  /** The goods as paid: after every discount, tax included, without the delivery fee. */
  readonly paidGoods: bigint;
  /** Refunds that succeeded and gave goods back. */
  readonly refunds: readonly {
    readonly amount: bigint;
    readonly cause: RefundCause;
    readonly requestedAt: Temporal.Instant;
  }[];
}

/** One stored row of `memberships.club_counted_orders`. */
export interface CountedOrder {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly accountId: Id<'Account'>;
  readonly deliveredAt: Temporal.Instant;
  readonly currency: string;
  readonly paidGoods: bigint;
  /** Everything refunded of the goods; at most `paidGoods`. */
  readonly refundedGoods: bigint;
  /**
   * The part of `refundedGoods` that does not lower a level the buyer already holds (a fault after
   * the delivery); it still does not count for the next period. At most `refundedGoods`.
   */
  readonly refundKeptForLevel: bigint;
}

/** The row of a delivered seller order. */
export function countedOrderOf(purchase: DeliveredPurchase): CountedOrder {
  let refunded = 0n;
  let kept = 0n;
  for (const refund of purchase.refunds) {
    refunded += refund.amount;
    // Goods refunded before the delivery never helped to reach a level, whatever the reason.
    const afterDelivery =
      refund.requestedAt.epochMilliseconds >= purchase.deliveredAt.epochMilliseconds;
    if (refund.cause === 'fault' && afterDelivery) kept += refund.amount;
  }
  const refundedGoods = refunded > purchase.paidGoods ? purchase.paidGoods : refunded;
  return {
    orderId: purchase.orderId,
    sellerOrderId: purchase.sellerOrderId,
    accountId: purchase.accountId,
    deliveredAt: purchase.deliveredAt,
    currency: purchase.currency,
    paidGoods: purchase.paidGoods,
    refundedGoods,
    refundKeptForLevel: kept > refundedGoods ? refundedGoods : kept,
  };
}

/**
 * How a fresh row compares with the stored one: `behind` when the stored one misses refunds, and
 * `mismatch` when it says something the orders never can take back (another amount, buyer or time,
 * or more refunded than the orders know). A delivery and a succeeded refund are final, so a
 * mismatch is a fault to look at, never repaired on a guess.
 */
export function compareCounted(
  stored: CountedOrder,
  fresh: CountedOrder,
): 'same' | 'behind' | 'mismatch' {
  if (
    stored.orderId !== fresh.orderId ||
    stored.accountId !== fresh.accountId ||
    stored.currency !== fresh.currency ||
    stored.paidGoods !== fresh.paidGoods ||
    stored.deliveredAt.epochMilliseconds !== fresh.deliveredAt.epochMilliseconds ||
    stored.refundedGoods > fresh.refundedGoods ||
    stored.refundKeptForLevel > fresh.refundKeptForLevel
  ) {
    return 'mismatch';
  }
  return stored.refundedGoods === fresh.refundedGoods &&
    stored.refundKeptForLevel === fresh.refundKeptForLevel
    ? 'same'
    : 'behind';
}
