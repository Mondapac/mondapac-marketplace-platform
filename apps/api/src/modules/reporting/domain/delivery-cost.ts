import type { Id, Money, Temporal } from '@mondapac/shared-kernel';

// The one rule of the delivery cost report (PR 1.3): what a courier delivery brought in, what it
// cost the platform, and whether that cost can be told yet. The admin's Delivery costs list shows
// the same figures from ordering (`docs/design/domain/ordering-admin-delivery-costs.md`).

/**
 * How far the cost of a delivery is known:
 * - `estimate`: from the quote or the booked price; the courier's invoice may still differ;
 * - `unknown`: a courier's price could not be read, or a fleet never answered a booking or a cancel;
 * - `waiting`: no courier has it yet, or the courier cancelled and no other one has it;
 * - `not-counted`: closed before a courier was booked, so there was no delivery;
 * - `not-recorded`: placed before quotes were kept, so nobody can tell what it cost.
 * Only `estimate` has a cost and a result: any other number would look better than it may be.
 */
export const DELIVERY_COST_STATUSES = [
  'estimate',
  'unknown',
  'waiting',
  'not-counted',
  'not-recorded',
] as const;
export type DeliveryCostStatus = (typeof DELIVERY_COST_STATUSES)[number];

/** The statuses that a later booking or answer settles: the nightly reconcile reads them again. */
export const UNSETTLED_COST_STATUSES = [
  'unknown',
  'waiting',
] as const satisfies readonly DeliveryCostStatus[];

/** One courier seller order as its owners report it now: ids, codes, instants and money only. */
export interface DeliveryCostSource {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  /** The currency of every plain amount below. */
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  readonly deliveryMethod: 'instant' | 'same_day' | 'scheduled';
  /** The region code of the drop-off; null when it cannot be told (a quote is kept for a day). */
  readonly deliveryState: string | null;
  readonly stage: DeliveryStage;
  /** Cancelled, or refunded in full (a pending refund counts), whatever the stage. */
  readonly closed: boolean;
  /** Ordering noted a courier booking. It can miss one: a booking or a fallback proves it too. */
  readonly courierBooked: boolean;
  readonly attention: DeliveryProblem | null;
  readonly quote: {
    readonly fleet: string;
    readonly amount: bigint;
    readonly margin: bigint;
  } | null;
  /** The delivery price before its discount, tax included. */
  readonly price: bigint;
  readonly discount: bigint;
  readonly freeDeliveryReason: FreeDeliveryReason | null;
  /** The delivery part of the refunds that succeeded. */
  readonly refunded: bigint;
  /** Shipping's live booking. */
  readonly booking: { readonly fleet: string; readonly progress: CourierProgress } | null;
  /** The fleet booked instead of the quoted one; a null price could not be read. */
  readonly fallback: { readonly fleet: string; readonly price: Money | null } | null;
  readonly fees: Money | null;
  /** Delivery money the seller ledger credited to the store by mistake and still holds. */
  readonly creditedByMistake: Money | null;
}

export type DeliveryStage =
  | 'awaiting-acceptance'
  | 'to-prepare'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';
export type FreeDeliveryReason = 'threshold' | 'offer' | 'both';
export type CourierProgress = 'booked' | 'picked-up' | 'delivered' | 'exception' | 'cancelled';
/** Why an admin must look at the delivery, as ordering holds it. */
export type DeliveryProblem =
  'no-carrier' | 'carrier-unknown' | 'cancel-unknown' | 'carrier-exception' | 'carrier-cancelled';

/** The figures of one delivery, in minor units of the source's currency, tax included. */
export interface DeliveryCost {
  readonly status: DeliveryCostStatus;
  /** The delivery price less its discount less what was refunded. */
  readonly buyerPaid: bigint;
  /** The fleet that has, or last had, the delivery; null when none is known to have been booked. */
  readonly bookedFleet: string | null;
  /** The booked price of a fallback; null without one, or when it could not be read. */
  readonly bookedPrice: bigint | null;
  readonly fees: bigint;
  readonly creditedByMistake: bigint;
  /** The courier's price that counts: 0 when the courier was cancelled. Null unless `estimate`. */
  readonly courierPrice: bigint | null;
  /** `courierPrice` plus `fees`. Null unless `estimate`. */
  readonly cost: bigint | null;
  /**
   * `buyerPaid` less `cost` less `creditedByMistake`: a gross margin before tax, negative when the
   * platform lost money. Null unless `estimate`.
   */
  readonly result: bigint | null;
}

/** The amount in the delivery's own currency, never negative; anything else is refused. */
function amountOf(value: Money | null, currency: string, what: string): bigint {
  if (value === null) return 0n;
  if (value.currency !== currency) {
    throw new RangeError(`reporting: ${what} in ${value.currency} on a delivery in ${currency}`);
  }
  if (value.amount < 0n) throw new RangeError(`reporting: ${what} is below zero`);
  return value.amount;
}

/**
 * The cost and the result of one delivery.
 *
 * - The courier's price is the booked price of the fallback fleet when there was one, even when it
 *   is cheaper than the quote; else the quote.
 * - A courier cancelled after it was booked costs its fees only, and only once the part is closed:
 *   an open part waits for another courier.
 * - Shipping's live booking tells whether a courier has it now; ordering's note of a problem counts
 *   only where shipping holds no booking (an order rebooked after a cancel has a new courier).
 * - A part closed before a courier was booked is not counted, also when it was cancelled with a
 *   partial refund only: there was no delivery to have a result.
 *
 * Throws `RangeError` on an amount in another currency and on a negative amount.
 */
export function deliveryCostOf(source: DeliveryCostSource): DeliveryCost {
  const { currency, booking, fallback } = source;
  const figures = {
    buyerPaid: source.price - source.discount - source.refunded,
    bookedFleet: fallback?.fleet ?? booking?.fleet ?? null,
    bookedPrice:
      fallback === null || fallback.price === null
        ? null
        : amountOf(fallback.price, currency, 'a booked price'),
    fees: amountOf(source.fees, currency, 'fleet fees'),
    creditedByMistake: amountOf(source.creditedByMistake, currency, 'a delivery credit'),
  };
  const without = (status: Exclude<DeliveryCostStatus, 'estimate'>): DeliveryCost => ({
    ...figures,
    status,
    courierPrice: null,
    cost: null,
    result: null,
  });
  if (source.quote === null) return without('not-recorded');

  const delivered = source.stage === 'delivered';
  const toShip = !delivered && source.stage !== 'shipped';
  const problem = delivered ? null : source.attention;
  // The fleet never answered a cancel, or a booking that shipping therefore does not hold.
  if (
    toShip &&
    (problem === 'cancel-unknown' || (problem === 'carrier-unknown' && booking === null))
  ) {
    return without('unknown');
  }
  // A picked-up parcel, a booking or a fallback proves a courier that ordering did not note.
  const booked = source.courierBooked || !toShip || booking !== null || fallback !== null;
  if (!booked) return without(source.closed ? 'not-counted' : 'waiting');

  const lostCourier =
    booking === null
      ? problem === 'carrier-cancelled' || problem === 'no-carrier'
      : !delivered && booking.progress === 'cancelled';
  if (lostCourier && !source.closed) return without('waiting');
  const courierGone = lostCourier || (toShip && source.closed);
  let courierPrice = 0n;
  if (!courierGone) {
    if (fallback !== null && figures.bookedPrice === null) return without('unknown');
    courierPrice = figures.bookedPrice ?? source.quote.amount;
  }
  const cost = courierPrice + figures.fees;
  return {
    ...figures,
    status: 'estimate',
    courierPrice,
    cost,
    result: figures.buyerPaid - cost - figures.creditedByMistake,
  };
}
