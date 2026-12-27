import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { DeliveryAttention } from '../domain/delivery-method';
import type { ShipmentStage } from '../domain/fulfilment-stage';
import type { FreeDeliveryReason, Fulfilment, LedgerState } from '../domain/order';
import type { LossBearer } from '../domain/refund';

/** The most seller orders or refunds one facts call answers; more is refused. */
export const MAX_REPORT_FACTS = 100;
/** The most ids one page of changes holds. */
export const MAX_REPORT_CHANGES = 500;

/** The most accounts one checkouts read answers (dashboards v2, phase 2: the shopping funnel). */
export const MAX_REPORT_CHECKOUTS = 5_000;
/** The most accounts one first-orders read takes (guest sign-up PR 1.2). */
export const MAX_FIRST_ORDER_ACCOUNTS = 1_000;
/** The longest window one checkouts read covers: a Market day of 25 hours, with a margin. */
export const MAX_REPORT_CHECKOUT_WINDOW_HOURS = 26;

/**
 * An account that placed an order (started checkout) in the window, and whether one of those
 * orders has been paid. Beside `firstOrdersPaidBefore` the only reporting read that names an account:
 * reporting passes the list unchanged to engagement's funnel count and never stores, logs or returns it.
 */
export interface ReportCheckout {
  readonly accountId: Id<'Account'>;
  readonly paid: boolean;
}

export interface ReportCheckouts {
  /** By account id; at most {@link MAX_REPORT_CHECKOUTS}. */
  readonly items: readonly ReportCheckout[];
  /** False when the window had more accounts than one read answers: do not count it. */
  readonly complete: boolean;
}

export type ReportingReadFailure = AccessDenied | { readonly code: 'validation.failed' };

/** An amount with its tax in minor units: `amount` includes the tax. */
export interface ReportAmount {
  readonly amount: bigint;
  readonly tax: bigint;
}

/** One order line's goods as charged: after its discount, with its tax. */
export interface ReportLine {
  readonly offerId: Id<'Offer'>;
  readonly quantity: number;
  readonly goods: ReportAmount;
  /** The tax rate frozen on the line; null when it was placed before tax was recorded (`tax` is 0). */
  readonly taxRateBps: number | null;
  /** What the platform paid of the discount, where that counts as part of the seller's taxed sale; else 0. */
  readonly platformDiscount: bigint;
}

/**
 * One seller order as reporting records it (dashboards upgrade phase 3). Ids and money only: no
 * name, address, email or customer. `paidAt` is the order's confirmation (the event
 * `ordering.order-paid.v1`), `cancelledAt` the order's cancellation. `shippedOnTime` compares the
 * moment the seller handed the order over (ready, else shipped) with its ready-by promise: null
 * when it has no promise or is still within it unshipped, false once the promise passed without it.
 */
export interface SellerOrderReportFacts {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly lines: readonly ReportLine[];
  /** The delivery the buyer paid, after its discount, with its tax. */
  readonly shipping: ReportAmount;
  /**
   * Whether the tax of that delivery was saved on the order. False: the buyer paid a delivery whose
   * tax nobody knows, and `shipping.tax` is 0 only because of that.
   */
  readonly shippingTaxRecorded: boolean;
  /**
   * Whether Mondapac itself was registered for the Market's indirect tax when the order was placed,
   * frozen then (ADR-0073 decision 6.4). Null is unknown, never "not registered".
   */
  readonly platformRegistered: boolean | null;
  readonly paidAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly shippedAt: Temporal.Instant | null;
  readonly shippedOnTime: boolean | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The buyer's delivery method, chosen at checkout (dashboards v2). */
  readonly deliveryMethod: 'pickup' | 'instant' | 'same_day' | 'scheduled';
  /**
   * Shipping's id of the delivery quote charged (a plain id): null for a pickup and for a seller
   * order placed before quotes were kept (delivery models, package 5). Reporting asks shipping for
   * its region; ordering never hands over the ship-to address.
   */
  readonly deliveryQuoteId: string | null;
  /**
   * Whether the seller order was the buyer's first paid order in the Market, and the buyer's first
   * paid order with this seller (dashboards v2: new and returning customers), frozen when the
   * payment was confirmed. Both null when unknown: unpaid, or paid before ordering recorded them.
   * A first order is always the first with its seller. The buyer is never named.
   */
  readonly buyerFirstOrder: boolean | null;
  readonly buyerFirstWithSeller: boolean | null;
  /**
   * Whether the seller was registered for the Market's indirect tax at placement, frozen then
   * (ADR-0073 decision 2). Null is unknown, never "not registered".
   */
  readonly sellerRegistered: boolean | null;
}

/** One goods line of a refund, with the Offer of the order line it refunds. */
export interface RefundReportLine {
  readonly offerId: Id<'Offer'>;
  readonly quantity: number;
  readonly goods: ReportAmount;
  /** The tax rate frozen on the order line. */
  readonly taxRateBps: number;
  /** As on {@link ReportLine}, for these units. */
  readonly platformDiscount: bigint;
}

/** One SUCCEEDED refund, with positive totals; `refundedAt` is when Stripe confirmed it. */
export interface RefundReportFacts {
  readonly refundId: Id<'Refund'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly total: ReportAmount;
  readonly shipping: ReportAmount;
  readonly refundedAt: Temporal.Instant;
  readonly lines: readonly RefundReportLine[];
  /** As frozen on the seller order it refunds, whatever the seller is now; null is unknown. */
  readonly sellerRegistered: boolean | null;
}

/**
 * Ordering's side of one courier delivery (delivery cost report, PR 1.2): a PAID seller order that
 * carries the delivery quote the buyer was charged for. Ids and money only, all amounts in minor
 * units of `currency` with the tax included: never the ship-to address, the buyer or the order's
 * reference. What the buyer paid for delivery is `price - discount - refunded`; reporting derives
 * it, with the courier's cost from shipping, so the rule has one home.
 */
export interface DeliveryReportFacts {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  /** The buyer's courier method; a pickup is never here. */
  readonly deliveryMethod: 'instant' | 'same_day' | 'scheduled';
  /** Where the seller order stands now, the shared rule of the admin lists. */
  readonly stage: ShipmentStage;
  /** How far the parcel got; the stage of a cancelled or refunded one no longer says it. */
  readonly fulfilment: Fulfilment;
  /**
   * Why an admin must look at the delivery; null when nothing is wrong. With `carrier-unknown` or
   * `cancel-unknown` before pickup nobody can tell whether a courier is due, so the cost is UNKNOWN.
   */
  readonly attention: DeliveryAttention | null;
  readonly cancelledAt: Temporal.Instant | null;
  /** Everything of it was refunded (a pending refund counts), whatever its stage. */
  readonly refundedInFull: boolean;
  /**
   * When shipping first confirmed a courier booking to ordering; null while there was none, or when
   * noting it failed (shipping's own booking is the proof).
   */
  readonly courierBookedAt: Temporal.Instant | null;
  /**
   * The courier quote frozen at placement: shipping's id of it (a plain id), the fleet that gave it,
   * the fleet's price and the platform's margin on top. Null for an order placed before quotes were
   * kept: what its delivery was expected to cost was never recorded.
   */
  readonly quote: {
    readonly quoteId: string;
    readonly fleet: string;
    readonly amount: bigint;
    readonly margin: bigint;
  } | null;
  /**
   * What the buyer paid for delivery plus `discount`. Where tax comes on top of the price, its tax
   * is the one after the discount, so only `price - discount` is exact.
   */
  readonly price: bigint;
  /** What promotions took off the delivery price (free delivery), always platform funded. */
  readonly discount: bigint;
  /** Why it was taken off; null without a discount, or when the order is older than the reason. */
  readonly freeDeliveryReason: FreeDeliveryReason | null;
  /** The delivery part of the refunds that SUCCEEDED; 0 when none. */
  readonly refunded: bigint;
}

/** One goods line of a paid order as Mondapac's net revenue needs it. */
export interface NetRevenueLine {
  /** The same line id as in the refunds here and in commission-payouts' rows. */
  readonly orderLineId: Id<'OrderLine'>;
  readonly quantity: number;
  /**
   * What the buyer was charged for the line: after its discount, tax included. A line placed before
   * its tax was recorded has tax 0 here, so where tax comes on top its amount is short by it: such
   * a line is not a known figure.
   */
  readonly goods: ReportAmount;
  /**
   * Whether the line's price includes its tax. It is the basis of `platformDiscount` and of the
   * ledger's `refund-sale` rows: compare a refunded amount with them after taking its tax out where
   * this is false.
   */
  readonly taxInclusive: boolean;
  /** The platform's share of the line's discount, on the price as set (see `taxInclusive`). */
  readonly platformDiscount: bigint;
}

/** One seller's part of the order. */
export interface NetRevenueSellerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /**
   * `pending`: its sale is not in the seller ledger yet, so its figures wait. `not-applicable`: it
   * is older than the ledger and never gets rows.
   */
  readonly ledgerState: LedgerState;
  readonly lines: readonly NetRevenueLine[];
}

/** The units of one order line a refund gave back. */
export interface NetRevenueRefundLine {
  readonly orderLineId: Id<'OrderLine'>;
  readonly quantity: number;
  /** What went back to the buyer for them, tax included. */
  readonly goods: ReportAmount;
}

/** One SUCCEEDED refund of the order. */
export interface NetRevenueRefund {
  readonly refundId: Id<'Refund'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** `platform`: Mondapac paid it and the seller ledger has no row for it. */
  readonly lossBearer: LossBearer;
  /** Null until the ledger worker handled the refund (also one with nothing to post). */
  readonly ledgerRecordedAt: Temporal.Instant | null;
  /** The goods lines; empty for a refund of the delivery alone, which the delivery facts carry. */
  readonly lines: readonly NetRevenueRefundLine[];
}

/**
 * Ordering's side of the net revenue of one PAID order (net revenue, PR 1.1): every seller order
 * and every succeeded refund of it. Ids and money only, in minor units of `currency`: no buyer,
 * address or order reference.
 */
export interface OrderNetRevenueFacts {
  readonly orderId: Id<'Order'>;
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  readonly sellerOrders: readonly NetRevenueSellerOrder[];
  readonly refunds: readonly NetRevenueRefund[];
}

/** Who pays for a discount, in minor units: its two parts add up to it. */
export interface ReportDiscountShares {
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

/** What the goods discounts of one seller's part of an order were, and what came back of them. */
export interface SellerOrderDiscounts {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** The goods after their discount, tax included, as GMV counts them: refunds never lower it. */
  readonly goodsAmount: bigint;
  /** Every discount on the goods, all promotions together. */
  readonly discount: ReportDiscountShares;
  /**
   * The part of `discount` given back with the units of the succeeded refunds the seller bears. A
   * refund the platform bears gives nothing back.
   */
  readonly returned: ReportDiscountShares;
}

/** The goods discounts of one order (marketing plan PR 0.8), a cancelled one too. */
export interface OrderDiscountFacts {
  readonly orderId: Id<'Order'>;
  readonly sellerOrders: readonly SellerOrderDiscounts[];
}

/** The longest window of first orders one {@link OrderingReportingFacade.repeatBuyers} covers. */
export const MAX_REPEAT_BUYERS_WINDOW_DAYS = 400;
/** The most days after the first order it looks for another one in. */
export const MAX_REPEAT_BUYERS_DAYS = 90;

/** The buyers whose first order was paid in a window, and those who then paid another one. */
export interface RepeatBuyers {
  readonly buyers: number;
  readonly boughtAgain: number;
}

/** How people see one seller's part of an order: `MP-7K3D-9QXA-2`. */
export interface SellerOrderReference {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
}

/** The most matches one {@link OrderingReportingFacade.deliveriesMatching} call answers. */
export const MAX_DELIVERY_MATCHES = 2_000;
/** The most open deliveries over the cost cap one call answers: each waits for an admin. */
export const MAX_DELIVERIES_OVER_CAP = 1_000;

/** What a row of the admin Deliveries list shows that only ordering knows. */
export interface DeliveryRowLabel {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly accountId: Id<'Account'>;
  /** PERSONAL DATA, never stored or logged; null without the customer key or without an answer. */
  readonly customer: { readonly displayName: string | null; readonly email: string } | null;
  /** The booked courier passed the Market's cost cap; `open` while the seller order is not closed. */
  readonly costOverCap: 'open' | 'closed' | null;
}

export interface DeliveryRowLabels {
  readonly rows: readonly DeliveryRowLabel[];
  /** identity could not answer: a missing customer does not mean that the admin may not see it. */
  readonly customersFailed: boolean;
}

/** What to look for: an order reference as typed, or a part of the customer's name. */
export type DeliveryMatchRequest =
  { readonly reference: string } | { readonly customerName: string };

export interface DeliveryMatches {
  /** The newest payments first, at most {@link MAX_DELIVERY_MATCHES}. */
  readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
  /** More customers or deliveries matched than one answer holds. */
  readonly capped: boolean;
  /** False when the caller may not search customer names. */
  readonly searched: boolean;
}

export interface SellerOrderRef {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

/** A seller order to read, or (`sellerOrderId` null) every seller order of the order. */
export interface SellerOrderQuery {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'> | null;
}

/** A half-open window `[from, to)`; `from` null means from the first record (the backfill). */
export interface ReportWindow {
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant;
}

export interface ReportChangesPage<T> {
  readonly items: readonly T[];
  /** The id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/**
 * What `reporting` may read of ordering (dashboards upgrade, option B, phase 3). Every method but
 * the four of the admin reports ({@link sellerOrderReferences}, {@link deliveryRowLabels},
 * {@link deliveriesMatching}, {@link deliveriesOverCostCap}) is rule `system`: only reporting's
 * worker, nightly reconcile and history backfill call it, as the Market's system actor. Those four
 * run as the admin who reads: key `ordering.order.view`, platform admins only. Not exposed over HTTP.
 */
export interface OrderingReportingFacade {
  /**
   * The facts of each requested seller order (at most {@link MAX_REPORT_FACTS}). A seller order
   * that is unknown, of another Market or not of the named order is absent; a null seller order
   * asks for every seller order of the order. A line placed before
   * its tax was recorded counts with tax 0: no tax is guessed.
   */
  sellerOrderReportFacts(
    context: CallContext,
    request: { readonly sellerOrders: readonly SellerOrderQuery[] },
  ): Promise<Result<readonly SellerOrderReportFacts[], ReportingReadFailure>>;

  /** The facts of each requested refund that SUCCEEDED (at most {@link MAX_REPORT_FACTS}). */
  refundReportFacts(
    context: CallContext,
    request: { readonly refundIds: readonly Id<'Refund'>[] },
  ): Promise<Result<readonly RefundReportFacts[], ReportingReadFailure>>;

  /**
   * The delivery facts of each requested seller order (at most {@link MAX_REPORT_FACTS}), by seller
   * order id. One that is unknown, unpaid, of another Market or a pickup is absent; one placed
   * before quotes were kept is here with a null `quote`.
   */
  deliveryReportFacts(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<readonly DeliveryReportFacts[], ReportingReadFailure>>;

  /**
   * The net revenue facts of each requested order (at most {@link MAX_REPORT_FACTS}), by order id.
   * One that is unknown, unpaid or of another Market is absent. Read this BEFORE the ledger rows of
   * commission-payouts: the rows of everything marked recorded here are then there. A refund that
   * succeeded between the two reads can have rows and be absent here; the rows name their refund.
   */
  orderNetRevenueFacts(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly OrderNetRevenueFacts[], ReportingReadFailure>>;

  /**
   * The goods discounts of each requested order (at most {@link MAX_REPORT_FACTS}), by order id. One
   * that is unknown or of another Market is absent. Rule `system`.
   */
  orderDiscountFacts(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly OrderDiscountFacts[], ReportingReadFailure>>;

  /**
   * Of the buyers whose first order was paid in `[from, to)`, how many paid another order within
   * `withinDays` days (of 24 hours) of it. Two totals, never a buyer. The caller is the admin who
   * reads the figure: keys `commission-payouts.settlement.view` and `promotions.promotion.manage`,
   * platform admins only. A group too large to read whole is `access.unavailable`.
   */
  repeatBuyers(
    context: CallContext,
    request: {
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
      readonly withinDays: number;
    },
  ): Promise<Result<RepeatBuyers, ReportingReadFailure>>;

  /**
   * The references of the requested seller orders (at most {@link MAX_REPORT_FACTS}), for the rows
   * of an admin report; one that is unknown or of another Market is absent. The caller is the admin
   * who reads the report: key `ordering.order.view`, platform admins only.
   */
  sellerOrderReferences(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<readonly SellerOrderReference[], ReportingReadFailure>>;

  /**
   * The labels of the requested seller orders (at most {@link MAX_REPORT_FACTS}); one that is
   * unknown or of another Market is absent. The customer needs `identity.customer-account.view`.
   */
  deliveryRowLabels(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<DeliveryRowLabels, ReportingReadFailure>>;

  /**
   * The paid courier seller orders of an order reference, or of the customers whose name contains
   * the text (2 to 80 characters; needs `identity.customer-account.view`, else `searched` is false).
   * Text that cannot be a reference is `validation.failed`; an identity that cannot answer is
   * `access.unavailable`, never an empty answer. The text is never logged.
   */
  deliveriesMatching(
    context: CallContext,
    request: DeliveryMatchRequest,
  ): Promise<Result<DeliveryMatches, ReportingReadFailure>>;

  /** The open courier seller orders whose booked courier passed the Market's cost cap. */
  deliveriesOverCostCap(
    context: CallContext,
  ): Promise<
    Result<
      { readonly sellerOrderIds: readonly Id<'SellerOrder'>[]; readonly capped: boolean },
      ReportingReadFailure
    >
  >;

  /**
   * The seller orders whose payment, acceptance, own or whole-order cancellation, ready, courier
   * booking, shipment, delivery or failed refund falls in the window, by seller order id after
   * `after`, at most `limit` (1 to {@link MAX_REPORT_CHANGES}).
   */
  sellerOrdersChanged(
    context: CallContext,
    request: {
      readonly window: ReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<ReportChangesPage<SellerOrderRef>, ReportingReadFailure>>;

  /** The refunds that succeeded in the window, by refund id after `after`, at most `limit`. */
  refundsSucceeded(
    context: CallContext,
    request: {
      readonly window: ReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<ReportChangesPage<Id<'Refund'>>, ReportingReadFailure>>;

  /**
   * The accounts that placed an order in the window (`[from, to)`, at most 26 hours: one Market
   * day), each once, with whether one of its orders of the window has been paid (confirmed, even
   * if cancelled later). For reporting's nightly shopping-funnel snapshot (dashboards v2, phase
   * 2), which hands the list unchanged to engagement. Rule `system`.
   */
  checkoutsStarted(
    context: CallContext,
    request: {
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
    },
  ): Promise<Result<ReportCheckouts, ReportingReadFailure>>;

  /**
   * Which of the accounts (at most {@link MAX_FIRST_ORDER_ACCOUNTS}) had their first order paid
   * before `before`, in no order; the others are absent. For reporting's daily roll-up of guest
   * sign-ups (guest sign-up PR 1.2), which keeps how many, never which. Rule `system`.
   */
  firstOrdersPaidBefore(
    context: CallContext,
    request: { readonly accountIds: readonly Id<'Account'>[]; readonly before: Temporal.Instant },
  ): Promise<Result<readonly Id<'Account'>[], ReportingReadFailure>>;
}

/** Nest token of the {@link OrderingReportingFacade}, provided and exported by `OrderingModule`. */
export const ORDERING_REPORTING_FACADE = Symbol('ORDERING_REPORTING_FACADE');
