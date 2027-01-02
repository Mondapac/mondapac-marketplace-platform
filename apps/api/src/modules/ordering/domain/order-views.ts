import type { DeliveryDelayView } from './delivery-delay';
import { money as makeMoney } from '@mondapac/shared-kernel';
import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryAttention, DeliveryMethod } from './delivery-method';
import {
  cardDueOf,
  creditOf,
  paidOrderCancellation,
  linesTax,
  sellerOrderStage,
  shippingTaxOf,
  type CancelKind,
  type OrderViewCancelReason,
  type RejectReason,
  type SellerOrderStage,
} from './order';
import type { ShipmentStage, OrderStageCounts } from './fulfilment-stage';
import type { PickupStatus } from './pickup-code';
import {
  formatOrderReference,
  formatSellerOrderReference,
  type OrderReferenceCode,
} from './order-reference';
import type {
  Fulfilment,
  OrderLine,
  OrderState,
  OrderStatus,
  PaymentState,
  SellerOrder,
  ShipTo,
} from './order';

// What the read use cases answer: ids, codes, minor-unit money and instants. Never a Stripe
// secret, a card detail or a session id.

export interface OrderLineView {
  readonly lineId: Id<'OrderLine'>;
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly lineAmount: Money;
  /** The line's discount from promotions (package T2); zero without one. */
  readonly discount: Money;
  readonly taxInclusive: boolean;
  /** The tax rate frozen at placement; null on lines placed before tax was recorded. */
  readonly taxRateBps: number | null;
  /** The product's tax category code frozen at placement; null on older orders. */
  readonly taxCategoryCode: string | null;
  /** The tax of the line (inside `lineAmount` when tax-inclusive); null when unknown. */
  readonly tax: Money | null;
}

export interface SellerOrderView {
  /** The seller order's own id. */
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The seller order's reference as people see it (`MP-7K3D-9QXA-2`): the order's plus its place. */
  readonly reference: string;
  readonly sellerId: Id<'Seller'>;
  readonly subtotal: Money;
  readonly shipping: Money;
  /** The discounts of the goods and of the delivery fee (package T2); zero without any. */
  readonly discount: Money;
  readonly shippingDiscount: Money;
  /** The tax on the delivery fee, frozen at placement; null on older orders. */
  readonly shippingTax: Money | null;
  /**
   * The delivery fee as the customer paid it (after its discount), tax included: what a refund
   * can give back of it at most. Null when the delivery tax was not recorded (an older order).
   */
  readonly shippingGross: Money | null;
  /**
   * The tax of the seller's lines plus the delivery tax where it was recorded; null when any
   * line was placed before tax was recorded.
   */
  readonly tax: Money | null;
  readonly total: Money;
  readonly fulfilment: Fulfilment;
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  readonly shippedAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The buyer's delivery method. */
  readonly deliveryMethod: DeliveryMethod;
  /** The buyer's window for a scheduled delivery; null for every other method. */
  readonly deliveryWindow: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  /** When the seller accepted the paid order; null while it waits for the seller's answer. */
  readonly acceptedAt: Temporal.Instant | null;
  /** The seller's deadline to accept or reject; null where the Market has no acceptance step. */
  readonly acceptBy: Temporal.Instant | null;
  /**
   * Where the seller order stands, derived from its times (seller accept flow). Null for a part of
   * an order nobody paid: it never reached its seller, so it has no stage (as the admin Orders
   * list's `parts[].stage` says).
   */
  readonly stage: SellerOrderStage | null;
  /** When the seller said the order is ready; null until then. */
  readonly readyAt: Temporal.Instant | null;
  /** The stored collect deadline (ADR-0064), for `collectBy`; no answer carries it by this name. */
  readonly collectDeadlineAt: Temporal.Instant | null;
  /** Set when the platform must look at the delivery (no carrier could take it). */
  readonly deliveryAttention: DeliveryAttention | null;
  /** When the seller order was cancelled; null otherwise. Final. */
  readonly cancelledAt: Temporal.Instant | null;
  /** Who cancelled it (admin, seller-rejected or customer); null while not cancelled. */
  readonly cancelKind: CancelKind | null;
  /** The seller's reason when it rejected the order; null otherwise. */
  readonly rejectReason: RejectReason | null;
  readonly lines: readonly OrderLineView[];
}

export interface OrderView {
  readonly orderId: Id<'Order'>;
  /** The order's reference as people see it (`MP-7K3D-9QXA`): unique in the Market, never changes. */
  readonly reference: string;
  /**
   * The stored status. A paid order an admin cancelled stays `confirmed` (its money, ledger and
   * documents follow the refunds); `cancelReason` and `cancelledAt` say it was cancelled.
   */
  readonly status: OrderStatus;
  readonly cancelReason: OrderViewCancelReason | null;
  readonly paymentState: PaymentState;
  readonly total: Money;
  /** The part of `total` paid with store credit (marketing 3.1); zero without any. */
  readonly storeCredit: Money;
  /** The part of `total` the card pays: the total less the store credit. */
  readonly cardAmount: Money;
  /** The tax of the whole order; null when any line was placed before tax was recorded. */
  readonly tax: Money | null;
  readonly createdAt: Temporal.Instant;
  readonly confirmedAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  /** Until when the customer can still pay; null once the order is no longer pending. */
  readonly payBy: Temporal.Instant | null;
  readonly sellerOrders: readonly SellerOrderView[];
}

/**
 * One of the customer's own orders, with the delivery address copied at checkout. `shipTo` is
 * null on orders placed before the address was recorded and once the account was erased.
 */
export interface OwnOrderView extends OrderView {
  readonly shipTo: ShipTo | null;
  /**
   * The pickup codes of the order's ready pickup parts that are not collected yet, for the buyer
   * only: the code to show the seller at the handover, how many wrong tries the seller has left
   * and whether the part is locked. SECRET: never logged, never in an event or an error.
   */
  readonly pickupCodes: readonly OwnPickupCodeView[];
  /**
   * Until when each ready pickup part can be collected; after it the platform cancels the part and
   * refunds it in full. A part the platform would not cancel has no entry.
   */
  readonly pickupDeadlines: readonly OwnPickupDeadlineView[];
  /**
   * The carrier's tracking link of each shipped part that has one, for the buyer's page: a plain
   * https URL, never built from user input. Empty when no part has one or shipping was out of
   * reach (the page then shows no link).
   */
  readonly trackingLinks: readonly OwnTrackingLinkView[];
  /**
   * The parts their courier will bring late, with the new time. Empty when none is late or shipping
   * was out of reach.
   */
  readonly deliveryDelays: readonly OwnDeliveryDelayView[];
}

/** One late part, in the buyer's own view of an order. */
export interface OwnDeliveryDelayView extends DeliveryDelayView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
}

/** One shipped part's tracking link, in the buyer's own view of an order. */
export interface OwnTrackingLinkView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly url: string;
}

/** One ready pickup part's code, in the buyer's own view of an order. */
export interface OwnPickupCodeView extends PickupStatus {
  readonly sellerId: Id<'Seller'>;
  readonly code: string;
}

/** Until when the buyer can collect one ready pickup part, in the buyer's own view of an order. */
export interface OwnPickupDeadlineView {
  readonly sellerId: Id<'Seller'>;
  readonly collectBy: Temporal.Instant;
}

/**
 * Where the buyer collects one pickup part, in the buyer's own view only. PERSONAL DATA of the
 * seller: never logged, stored, cached, mailed or put in an event.
 */
export interface OwnPickupAddressView {
  readonly sellerId: Id<'Seller'>;
  /** The address as display lines; null when it cannot be read now. */
  readonly lines: readonly string[] | null;
}

export interface AdminOrderView extends OrderView {
  readonly accountId: Id<'Account'>;
  readonly paymentIntentId: string | null;
  /** The tax rate version in force at placement; null for the Market's built-in rates. */
  readonly taxStrategyId: Id<'TaxStrategy'> | null;
}

/** Who placed an order, for an admin entitled to see it. PERSONAL DATA: never logged. */
export interface OrderCustomerView {
  readonly displayName: string | null;
  readonly email: string;
}

/** An order line with its published names (seller text); both are null when unknown. */
export interface LabelledLineView extends OrderLineView {
  readonly productName: string | null;
  readonly variantLabel: string | null;
  /** The product's primary category (published), for the line's picture only; null if unknown. */
  readonly categoryId: string | null;
  /** The product and its first clean published photo, for a thumbnail only; null if unknown. */
  readonly productId: string | null;
  readonly primaryImageId: string | null;
}

/** A seller's part of an order with the public store name (null when unknown). */
export interface LabelledSellerOrderView extends Omit<SellerOrderView, 'lines'> {
  readonly storeName: string | null;
  readonly lines: readonly LabelledLineView[];
}

/** An admin order with the names the admin pages show. */
export interface LabelledAdminOrderView extends Omit<AdminOrderView, 'sellerOrders'> {
  /** Null when unknown or when the admin may not see customers. */
  readonly customer: OrderCustomerView | null;
  readonly sellerOrders: readonly LabelledSellerOrderView[];
}

/** A customer's own order with the names the buyer site shows (product, Variant, store). */
export interface LabelledOrderView extends Omit<OrderView, 'sellerOrders'> {
  readonly sellerOrders: readonly LabelledSellerOrderView[];
}

/** The customer's own order with its delivery address and pickup codes, labelled. */
export interface LabelledOwnOrderView extends Omit<OwnOrderView, 'sellerOrders'> {
  readonly sellerOrders: readonly LabelledSellerOrderView[];
}

/** A seller order as the seller panel shows it, with the published names of its lines. */
export interface LabelledSellerOrderDetailView extends Omit<SellerOrderDetailView, 'lines'> {
  readonly lines: readonly LabelledLineView[];
}

/**
 * One refund of the seller's own seller order, as its page shows it: who asked (an admin, or the
 * seller for unavailable units), the state, the money and the units. No account id, Stripe id or
 * loss reason code.
 */
export interface SellerOrderRefundView {
  readonly refundId: Id<'Refund'>;
  readonly requestedBy: 'admin' | 'seller' | 'customer' | 'system';
  readonly state: 'pending' | 'succeeded' | 'failed';
  readonly reason: string;
  /** What goes back to the customer, tax included (lines plus shipping). */
  readonly amount: Money;
  /** The shipping part of `amount`; null when none. */
  readonly shipping: Money | null;
  readonly lines: readonly { readonly orderLineId: Id<'OrderLine'>; readonly quantity: number }[];
  readonly requestedAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}

/**
 * How a shop knows the customer of its own order: the customer's code for that shop and their
 * first name, nothing else (owner decision 2026-11-17, as the shop's Customers list).
 */
export interface SellerOrderCustomerView {
  readonly code: string;
  readonly firstName: string | null;
}

/**
 * One seller order as its seller handles it. The shop never gets the delivery address, the
 * recipient's full name or phone: the platform books the delivery (owner decision 2026-11-17).
 */
export interface LabelledSellerOrderShipView extends LabelledSellerOrderDetailView {
  /**
   * The customer's code for this shop and first name; null while the shop's customer row is not
   * written yet (it follows the payment) or when it could not be read.
   */
  readonly customer: SellerOrderCustomerView | null;
  /**
   * The customer's note to this shop, from the sealed delivery details. Null when none was
   * written, on older orders, once the account was erased and whenever `sellerMaySeeShipTo`
   * says no: once refunded in full, 30 days after delivery or 60 days after an undelivered
   * shipment (owner decisions 2026-11-14 and 2026-11-15).
   */
  readonly buyerNote: string | null;
  /** Every refund of the seller order, oldest first (failed ones too: nothing went back). */
  readonly refunds: readonly SellerOrderRefundView[];
  /**
   * For a ready pickup order not yet collected: the tries left and the lock, never the code.
   * Null for every other order.
   */
  readonly pickup: PickupStatus | null;
  /**
   * For a ready pickup order not yet collected: when the platform cancels it if the buyer has not
   * come (ready mark plus the Market's ready grace). Null for every other order, or when the
   * automatic cancel is off.
   */
  readonly collectBy: Temporal.Instant | null;
  /** The courier will be late, with the new time; null when on time, over or unknown. */
  readonly deliveryDelay: DeliveryDelayView | null;
}

/** The seller's paid seller orders per fulfilment step, whatever the page or filter. */
export interface SellerOrderCounts {
  /** To ship excludes cancelled orders: those wait for no packing. */
  readonly toShip: number;
  /** The part of To ship that waits for the seller's answer (not accepted, not cancelled). */
  readonly awaitingAcceptance: number;
  /** The part of To ship accepted and not ready yet. */
  readonly preparing: number;
  /** The part of To ship marked ready and not handed over yet. */
  readonly ready: number;
  /**
   * Cancelled orders, the Closed tab: rejected, expired, or cancelled by an admin or the buyer
   * (stored fulfilment stays to-ship; `cancelledAt` marks them).
   */
  readonly cancelled: number;
  readonly shipped: number;
  readonly delivered: number;
}

/** The Market's orders per status, whatever the page or filter. */
export interface OrderStatusCounts {
  readonly pendingPayment: number;
  readonly confirmed: number;
  readonly cancelled: number;
}

/**
 * The tab counts of a customer's own orders list, over every PAID order of the account (not just
 * the page loaded): `all` is the sum of the other three. An order is cancelled when its stored status
 * is cancelled or every one of its seller orders was cancelled; delivered when every seller order is
 * delivered; in progress otherwise.
 */
export interface OwnOrderTabCounts {
  readonly all: number;
  readonly inProgress: number;
  readonly delivered: number;
  readonly cancelled: number;
}

export interface LabelledSellerOrderPageView {
  readonly sellerOrders: readonly LabelledSellerOrderDetailView[];
  readonly counts: SellerOrderCounts;
  /** Pass back as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
  /** Set only in page mode (`page` asked for); null in cursor mode. */
  readonly paging: OrderListPaging | null;
}

/**
 * The page block of an offset page. `pages` mode (List paging: page numbers) carries the total;
 * `prev-next` never counts, so `total` is null and `hasNext` tells whether a next page exists.
 */
export interface OrderListPaging {
  readonly mode: 'pages' | 'prev-next';
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly hasNext: boolean;
}

/** A seller order row of the seller list with the row actions the caller may run on it. */
export interface SellerOrderListRow extends LabelledSellerOrderDetailView {
  readonly actions: readonly string[];
}

/** The seller list as the panel gets it: rows carry their `actions`. */
export interface SellerOrderListView extends Omit<LabelledSellerOrderPageView, 'sellerOrders'> {
  readonly sellerOrders: readonly SellerOrderListRow[];
}

/** An admin order row with the row actions the caller may run on it. */
export interface AdminOrderListRow extends AdminOrderPageRow {
  readonly actions: readonly string[];
}

/** The admin list as the panel gets it: rows carry their `actions`. */
export interface AdminOrderListView extends Omit<AdminOrderPageView, 'orders'> {
  readonly orders: readonly AdminOrderListRow[];
}

/**
 * One seller part of an order as the admin Orders list shows it (the Sellers column, the stage
 * highlight, Next deadline): where it stands and the deadlines the platform watches on it.
 */
export interface AdminOrderPartView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  /** Null for a part of an order nobody paid: it has no stage yet. */
  readonly stage: ShipmentStage | null;
  readonly deliveryMethod: DeliveryMethod;
  readonly deliveryAttention: DeliveryAttention | null;
  /** The platform's fallback fleet cost passed the Market's cap and the part is still open. */
  readonly costOverCap: boolean;
  /** The seller's deadline to answer, while the part awaits it; otherwise null. */
  readonly acceptBy: Temporal.Instant | null;
  /** When the platform cancels a ready pickup its buyer has not collected; otherwise null. */
  readonly collectBy: Temporal.Instant | null;
}

/** A row of the admin Orders list: the order, its parts and its nearest open deadline. */
export interface AdminOrderPageRow extends LabelledAdminOrderView {
  readonly parts: readonly AdminOrderPartView[];
  /** The soonest of the parts' `acceptBy` and `collectBy`; null when none is open. */
  readonly nextDeadline: Temporal.Instant | null;
}

/** The admin list: a page of labelled orders and the Market's counts per status. */
export interface AdminOrderPageView extends OrderPageView<AdminOrderPageRow> {
  readonly counts: OrderStatusCounts;
  /**
   * Orders per stage chip and group (and `all`): the tab counts, over the whole Market. The
   * `needs-action` count is the menu badge. An order is counted in every stage it matches.
   */
  readonly stages: OrderStageCounts;
  /** True when a `search` matched more customers or stores than the list follows (200 each). */
  readonly searchCapped: boolean;
  /**
   * What a `search` looked in: `customers-and-stores`, or `stores` when the admin may not see
   * customer names. Null when no search was asked.
   */
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  /** Set when the caller asked for an offset page: the page and, in `pages` mode, the total. */
  readonly paging: OrderListPaging | null;
}

export interface OrderPageView<V> {
  readonly orders: readonly V[];
  /** Pass back as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

const lineView = (line: OrderLine, currency: string): OrderLineView => ({
  lineId: line.id,
  offerId: line.offerId,
  variantId: line.variantId,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  lineAmount: makeMoney(line.lineAmount, currency),
  discount: makeMoney(line.discountAmount, currency),
  taxInclusive: line.taxInclusive,
  taxRateBps: line.taxRateBps,
  taxCategoryCode: line.taxCategoryCode,
  tax: line.taxAmount === null ? null : makeMoney(line.taxAmount, currency),
});

/** The tax of the lines plus the shipping tax that was recorded for them (`extra`). */
const taxOf = (lines: readonly OrderLine[], currency: string, extra = 0n): Money | null => {
  const tax = linesTax(lines);
  return tax === null ? null : makeMoney(tax + extra, currency);
};

const shippingTaxView = (seller: SellerOrder, currency: string): Money | null =>
  seller.shippingTax === null ? null : makeMoney(seller.shippingTax, currency);

const shippingGrossView = (seller: SellerOrder, currency: string): Money | null =>
  seller.shippingTax === null || seller.shippingTaxInclusive === null
    ? null
    : makeMoney(
        seller.shipping -
          seller.shippingDiscount +
          (seller.shippingTaxInclusive ? 0n : seller.shippingTax),
        currency,
      );

/** A seller order as a seller sees it in the panel: its own part of one paid order. */
export interface SellerOrderDetailView extends SellerOrderView {
  /** A seller sees only paid seller orders, so its view always has a stage. */
  readonly stage: SellerOrderStage;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly paidAt: Temporal.Instant;
}

export interface SellerOrderPageView {
  readonly sellerOrders: readonly SellerOrderDetailView[];
  /** Pass back as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

export function sellerOrderDetailView(record: {
  readonly sellerOrder: SellerOrder;
  readonly orderId: Id<'Order'>;
  readonly orderReference: OrderReferenceCode;
  readonly currency: string;
  readonly confirmedAt: Temporal.Instant;
  readonly lines: readonly OrderLine[];
}): SellerOrderDetailView {
  const { sellerOrder: seller, currency } = record;
  const lines = record.lines.filter((line) => line.sellerOrderId === seller.id);
  return {
    sellerOrderId: seller.id,
    reference: formatSellerOrderReference(record.orderReference, seller.position),
    orderId: record.orderId,
    paidAt: record.confirmedAt,
    sellerId: seller.sellerId,
    subtotal: makeMoney(seller.subtotal, currency),
    shipping: makeMoney(seller.shipping, currency),
    discount: makeMoney(seller.discount, currency),
    shippingDiscount: makeMoney(seller.shippingDiscount, currency),
    shippingTax: shippingTaxView(seller, currency),
    shippingGross: shippingGrossView(seller, currency),
    tax: taxOf(lines, currency, shippingTaxOf(seller)),
    total: makeMoney(seller.total, currency),
    fulfilment: seller.fulfilment,
    carrier: seller.carrier,
    trackingRef: seller.trackingRef,
    shippedAt: seller.shippedAt,
    deliveredAt: seller.deliveredAt,
    deliveryMethod: seller.deliveryMethod,
    deliveryWindow: seller.deliveryWindow,
    acceptedAt: seller.acceptedAt,
    acceptBy: seller.acceptBy,
    stage: sellerOrderStage(seller),
    readyAt: seller.readyAt,
    collectDeadlineAt: seller.collectDeadlineAt,
    deliveryAttention: seller.deliveryAttention,
    cancelledAt: seller.cancelledAt,
    cancelKind: seller.cancelKind,
    rejectReason: seller.rejectReason,
    lines: lines.map((line) => lineView(line, currency)),
  };
}

export function orderView(order: OrderState): OrderView {
  const currency = order.total.currency;
  const money = (amount: bigint): Money => makeMoney(amount, currency);
  const cancelled = paidOrderCancellation(order);
  return {
    orderId: order.id,
    reference: formatOrderReference(order.reference),
    status: order.status,
    cancelReason: cancelled === null ? order.cancelReason : cancelled.reason,
    paymentState: order.paymentState,
    total: order.total,
    storeCredit: money(creditOf(order)),
    cardAmount: money(cardDueOf(order)),
    tax: taxOf(
      order.lines,
      currency,
      order.sellerOrders.reduce((sum, seller) => sum + shippingTaxOf(seller), 0n),
    ),
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt,
    cancelledAt: cancelled?.at ?? order.cancelledAt,
    payBy: order.status === 'pending-payment' ? order.paymentExpiresAt : null,
    sellerOrders: order.sellerOrders.map((seller) => {
      const lines = order.lines.filter((line) => line.sellerOrderId === seller.id);
      return {
        sellerOrderId: seller.id,
        reference: formatSellerOrderReference(order.reference, seller.position),
        sellerId: seller.sellerId,
        subtotal: money(seller.subtotal),
        shipping: money(seller.shipping),
        discount: money(seller.discount),
        shippingDiscount: money(seller.shippingDiscount),
        shippingTax: shippingTaxView(seller, currency),
        shippingGross: shippingGrossView(seller, currency),
        tax: taxOf(lines, currency, shippingTaxOf(seller)),
        total: money(seller.total),
        fulfilment: seller.fulfilment,
        carrier: seller.carrier,
        trackingRef: seller.trackingRef,
        shippedAt: seller.shippedAt,
        deliveredAt: seller.deliveredAt,
        deliveryMethod: seller.deliveryMethod,
        deliveryWindow: seller.deliveryWindow,
        acceptedAt: seller.acceptedAt,
        acceptBy: seller.acceptBy,
        // An order nobody paid never reached its sellers: its parts have no stage (BUG-F07).
        stage: order.confirmedAt === null ? null : sellerOrderStage(seller),
        readyAt: seller.readyAt,
        collectDeadlineAt: seller.collectDeadlineAt,
        deliveryAttention: seller.deliveryAttention,
        cancelledAt: seller.cancelledAt,
        cancelKind: seller.cancelKind,
        rejectReason: seller.rejectReason,
        lines: lines.map((line) => lineView(line, currency)),
      };
    }),
  };
}

export const adminOrderView = (order: OrderState): AdminOrderView => ({
  ...orderView(order),
  accountId: order.accountId,
  paymentIntentId: order.stripePaymentIntentId,
  taxStrategyId: order.taxStrategyId,
});
