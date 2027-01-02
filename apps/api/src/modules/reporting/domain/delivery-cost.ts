import type { Id, Money, Temporal } from '@mondapac/shared-kernel';

// The one rule of the delivery cost report (PR 1.3): what a courier delivery brought in, what it
// cost the platform, and whether that cost can be told yet. The admin's Delivery costs list shows
// the same figures from ordering (`docs/design/domain/ordering-admin-delivery-costs.md`).

/**
 * How far the cost of a delivery is known:
 * - `confirmed`: the courier billed the trip, or its cancel, on a confirmed invoice;
 * - `estimate`: what the courier says it charged, else the booked price, else the quote; its invoice
 *   may still differ;
 * - `unknown`: a courier's price could not be read, or a fleet never answered a booking or a cancel;
 * - `waiting`: no courier has it yet, or the courier cancelled and no other one has it;
 * - `not-counted`: closed before a courier was booked, so there was no delivery;
 * - `not-recorded`: placed before quotes were kept, so nobody can tell what it cost.
 * Only the first two have a cost and a result: any other number would look better than it may be.
 */
export const DELIVERY_COST_STATUSES = [
  'confirmed',
  'estimate',
  'unknown',
  'waiting',
  'not-counted',
  'not-recorded',
] as const;
export type DeliveryCostStatus = (typeof DELIVERY_COST_STATUSES)[number];

/** The statuses with a courier price, a cost and a result: the ones the report adds up. */
export const TOLD_COST_STATUSES = [
  'confirmed',
  'estimate',
] as const satisfies readonly DeliveryCostStatus[];
export type ToldCostStatus = (typeof TOLD_COST_STATUSES)[number];

export const isToldCost = (status: DeliveryCostStatus): status is ToldCostStatus =>
  (TOLD_COST_STATUSES as readonly DeliveryCostStatus[]).includes(status);

/** The statuses that a later booking or answer settles: the nightly reconcile reads them again. */
export const UNSETTLED_COST_STATUSES = [
  'unknown',
  'waiting',
] as const satisfies readonly DeliveryCostStatus[];

/** Where the courier's price comes from, the surest first. */
export const COURIER_PRICE_SOURCES = ['invoice', 'fleet', 'booked', 'quote'] as const;
export type CourierPriceSource = (typeof COURIER_PRICE_SOURCES)[number];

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
  /** Fleet fees, each once: as reported or charged, or as a confirmed invoice billed them. */
  readonly fees: Money | null;
  /** What confirmed courier invoices billed for it; null when none did. */
  readonly invoiced: InvoicedCost | null;
  /** What the courier says it charged, without what an invoice counts; null when it told nothing. */
  readonly charged: ChargedCost | null;
  /** Delivery money the seller ledger credited to the store by mistake and still holds. */
  readonly creditedByMistake: Money | null;
}

export interface InvoicedCost {
  /** The trip as billed by the last courier; null while no confirmed invoice has it. */
  readonly price: Money | null;
  /** The last courier billed a cancel. */
  readonly cancelBilled: boolean;
  /** Adjustments and the trip of a replaced courier; below zero for money given back. */
  readonly other: Money;
  /** Charges in dispute: billed, and part of no cost. */
  readonly disputed: { readonly charges: number; readonly amount: Money };
}

export interface ChargedCost {
  /** The trip of the last courier, also when an invoice bills it; null while it charged none. */
  readonly price: Money | null;
  /** The last courier charged a cancellation. */
  readonly cancelCharged: boolean;
  /** Money given back (below zero) and the trip of a replaced courier. */
  readonly other: Money;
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
  /** The other charges of its invoices and of the courier itself, signed: never the same one twice. */
  readonly invoiceOther: bigint;
  /** Its charges in dispute, whatever the status: never in the cost. */
  readonly disputedCharges: number;
  readonly disputedAmount: bigint;
  /**
   * The courier's price expected before its invoice: 0 when the courier was cancelled, the billed
   * price when nothing told what to expect. Null unless the cost is told.
   */
  readonly courierEstimate: bigint | null;
  /** The courier's price that counts: billed, else the estimate. Null unless the cost is told. */
  readonly courierPrice: bigint | null;
  /** Where `courierPrice` comes from; null without one, and for a cancelled courier that charged nothing. */
  readonly priceSource: CourierPriceSource | null;
  /** `courierPrice` plus `fees` plus `invoiceOther`. Null unless the cost is told. */
  readonly cost: bigint | null;
  /**
   * `buyerPaid` less `cost` less `creditedByMistake`: a gross margin before tax, negative when the
   * platform lost money. Null unless the cost is told.
   */
  readonly result: bigint | null;
}

/** The amount in the delivery's own currency; another currency is refused. */
function signedAmountOf(value: Money | null, currency: string, what: string): bigint {
  if (value === null) return 0n;
  if (value.currency !== currency) {
    throw new RangeError(`reporting: ${what} in ${value.currency} on a delivery in ${currency}`);
  }
  return value.amount;
}

/** The same, never negative. */
function amountOf(value: Money | null, currency: string, what: string): bigint {
  const amount = signedAmountOf(value, currency, what);
  if (amount < 0n) throw new RangeError(`reporting: ${what} is below zero`);
  return amount;
}

/**
 * The cost and the result of one delivery.
 *
 * - The courier's price is the booked price of the fallback fleet when there was one, even when it
 *   is cheaper than the quote; else the quote. What the courier itself charged replaces both.
 * - Once a confirmed invoice bills the trip, the billed price replaces that estimate, also where the
 *   estimate is unknown. The other charges it bills are added whether or not it bills the trip.
 * - A courier cancelled after it was booked costs its fees only (and its trip, if it billed one), and
 *   only once the part is closed: an open part waits for another courier.
 * - Shipping's live booking tells whether a courier has it now; ordering's note of a problem counts
 *   only where shipping holds no booking (an order rebooked after a cancel has a new courier).
 * - A part closed before a courier was booked is not counted, also when it was cancelled with a
 *   partial refund only: there was no delivery to have a result.
 *
 * Throws `RangeError` on an amount in another currency and on a negative amount.
 */
export function deliveryCostOf(source: DeliveryCostSource): DeliveryCost {
  const { currency, booking, fallback, invoiced } = source;
  const billed =
    invoiced === null || invoiced.price === null
      ? null
      : amountOf(invoiced.price, currency, 'a billed price');
  const charged = source.charged?.price
    ? amountOf(source.charged.price, currency, 'a charged price')
    : null;
  const figures = {
    buyerPaid: source.price - source.discount - source.refunded,
    bookedFleet: fallback?.fleet ?? booking?.fleet ?? null,
    bookedPrice:
      fallback === null || fallback.price === null
        ? null
        : amountOf(fallback.price, currency, 'a booked price'),
    fees: amountOf(source.fees, currency, 'fleet fees'),
    creditedByMistake: amountOf(source.creditedByMistake, currency, 'a delivery credit'),
    invoiceOther:
      signedAmountOf(invoiced?.other ?? null, currency, 'an invoice charge') +
      signedAmountOf(source.charged?.other ?? null, currency, 'a courier charge'),
    disputedCharges: invoiced?.disputed.charges ?? 0,
    disputedAmount: signedAmountOf(
      invoiced?.disputed.amount ?? null,
      currency,
      'a disputed charge',
    ),
  };
  const without = (status: Exclude<DeliveryCostStatus, ToldCostStatus>): DeliveryCost => ({
    ...figures,
    status,
    courierEstimate: null,
    courierPrice: null,
    priceSource: null,
    cost: null,
    result: null,
  });
  if (source.quote === null) return without('not-recorded');

  const delivered = source.stage === 'delivered';
  const toShip = !delivered && source.stage !== 'shipped';
  const problem = delivered ? null : source.attention;
  // A charge answers what the fleet did not: the trip, or the cancel of a closed part.
  const cancelBilled = invoiced?.cancelBilled === true && source.closed;
  const cancelCharged = source.charged?.cancelCharged === true && source.closed;
  // The fleet never answered a cancel, or a booking that shipping therefore does not hold.
  if (
    toShip &&
    billed === null &&
    charged === null &&
    !cancelBilled &&
    !cancelCharged &&
    (problem === 'cancel-unknown' || (problem === 'carrier-unknown' && booking === null))
  ) {
    return without('unknown');
  }
  // A picked-up parcel, a booking, a fallback or a charge proves a courier that ordering did not note.
  const booked =
    source.courierBooked ||
    !toShip ||
    booking !== null ||
    fallback !== null ||
    invoiced !== null ||
    source.charged !== null;
  if (!booked) return without(source.closed ? 'not-counted' : 'waiting');

  const lostCourier =
    booking === null
      ? problem === 'carrier-cancelled' || problem === 'no-carrier'
      : !delivered && booking.progress === 'cancelled';
  if (lostCourier && !source.closed) return without('waiting');
  const courierGone = lostCourier || (toShip && source.closed);
  let courierEstimate = charged ?? 0n;
  let expected: CourierPriceSource | null = charged !== null || cancelCharged ? 'fleet' : null;
  if (!courierGone && charged === null) {
    const unreadable = fallback !== null && figures.bookedPrice === null;
    if (unreadable && billed === null) return without('unknown');
    courierEstimate =
      unreadable && billed !== null ? billed : (figures.bookedPrice ?? source.quote.amount);
    expected = figures.bookedPrice === null ? 'quote' : 'booked';
  }
  const courierPrice = billed ?? courierEstimate;
  const cost = courierPrice + figures.fees + figures.invoiceOther;
  const confirmed = billed !== null || (courierGone && cancelBilled);
  return {
    ...figures,
    status: confirmed ? 'confirmed' : 'estimate',
    courierEstimate,
    courierPrice,
    priceSource: confirmed ? 'invoice' : expected,
    cost,
    result: figures.buyerPaid - cost - figures.creditedByMistake,
  };
}
