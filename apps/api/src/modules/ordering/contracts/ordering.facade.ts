import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  AdminCustomerPaymentsFailure,
  CustomerPaymentsPage,
  CustomerPaymentsRequest,
} from '../application/use-cases/admin-customer-payments.use-case';
import type { AccessDenied } from '../../../platform/authz';
import type {
  DeliveredPaidGoods,
  DeliveredPaidGoodsCursor,
  PaidGoodsRefund,
} from '../domain/paid-goods';
import type { ContactMatches } from '../domain/contact-match';
import type { RefundReason } from '../domain/refund';

/** An order whose PaymentIntent payments has to look at. */
export interface UnconfirmedPayment {
  readonly orderId: Id<'Order'>;
  readonly paymentIntentId: string;
}

/** A payment the provider holds on a card, as the webhook receiver reports it. */
export interface AuthorisedPayment {
  readonly orderId: string;
  /**
   * The PaymentIntent of the card payment made on the MondaPac page. An order that already names
   * its PaymentIntent is only ever paid by that one; any other is voided.
   */
  readonly paymentIntentId: string;
  /** What the provider holds; it must equal the order total or the payment is voided. */
  readonly amount: Money;
  /**
   * The payment method the provider holds, read from the provider. Required: it is checked again
   * here, because the browser can confirm the same PaymentIntent with another card after the
   * first token was checked. A missing one, or a method that is not an accepted card, is voided,
   * never captured.
   */
  readonly card?: { readonly methodType: string; readonly brand: string | null } | null;
  /**
   * Whether the provider has already taken the money (the PaymentIntent, read now, is `succeeded`),
   * and does not only hold it. Such an order is never cancelled for want of a deadline (ADR-0064).
   */
  readonly captured: boolean;
  /** Which try of the same event this is, from 1. */
  readonly attempt: number;
}

export type PaymentFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' }
  /** A temporary fault: handle the same event again later. */
  | { readonly code: 'ordering.try-again' };

/**
 * What the order emails need from a paid order (Phase 6 package 1): ids, quantities and the
 * currency. No customer name, address, email or amount. The customer's account id is for the
 * address lookup in `identity` only.
 */
export interface OrderNotice {
  readonly orderId: string;
  /** The order's reference as people see it (`MP-7K3D-9QXA`): what the emails quote. */
  readonly reference: string;
  readonly accountId: Id<'Account'>;
  /** When the customer placed it, which can be before the payment. */
  readonly placedAt: Temporal.Instant;
  readonly sellerOrders: readonly {
    readonly sellerOrderId: Id<'SellerOrder'>;
    /** The seller order's reference (`MP-7K3D-9QXA-2`): what the seller's emails quote. */
    readonly reference: string;
    readonly sellerId: Id<'Seller'>;
    /** The buyer's delivery method: the "ready" mail of a pickup order says collect, the others say it goes out. */
    readonly deliveryMethod: 'pickup' | 'instant' | 'same_day' | 'scheduled';
    /**
     * True when the seller order was accepted at payment, with no seller answer to wait for (the
     * Market's acceptance step is off, or the Market accepts automatically): the order
     * confirmation then says so and no separate "accepted" mail goes out. False while the seller
     * has still to answer, and after a seller accepted it itself.
     */
    readonly acceptedAtPayment: boolean;
    /**
     * Until when the buyer can collect a ready pickup; after it the platform cancels the part. Null for
     * any other part, and when the platform would not cancel it or the deadline cannot be read.
     */
    readonly collectBy: Temporal.Instant | null;
    readonly lines: readonly {
      readonly offerId: Id<'Offer'>;
      readonly quantity: number;
    }[];
  }[];
}

/** `null` in the success case is not used: an unknown or unpaid order is `ordering.order-not-found`. */
export type OrderNoticeFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' };

/**
 * What the "Shipped" email needs from a shipped seller order: the customer's account id (for the
 * address lookup in `identity` only), the carrier and the tracking number the seller typed in.
 */
export interface ShipmentNotice {
  readonly orderId: string;
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly accountId: Id<'Account'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly carrier: string;
  readonly trackingRef: string | null;
  /** The fleet's tracking page when a delivery fleet carried it and gave one: https only. */
  readonly trackingUrl: string | null;
}

/** An unknown, foreign-Market, unpaid or not yet shipped seller order is `ordering.order-not-found`. */
export type ShipmentNoticeFailure = OrderNoticeFailure;

/**
 * What the customer's refund emails need from a refund Stripe confirmed (`ordering.refund-
 * succeeded.v1`): the customer's account id (for the address lookup in `identity` only), the
 * reason code, the amount given back and how many units it covered. No name, address or Stripe id.
 */
export interface RefundNotice {
  readonly orderId: string;
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly accountId: Id<'Account'>;
  readonly refundId: Id<'Refund'>;
  /** `SELLER_UNAVAILABLE_REASON` when the seller marked the units unavailable (decision 6). */
  readonly reason: RefundReason;
  /** `system`: the platform, when the seller did not answer by the acceptance deadline. */
  readonly requestedBy: 'admin' | 'seller' | 'customer' | 'system';
  readonly amount: Money;
  readonly units: number;
  /** Whether every unit of the order is now refunded (this refund and the succeeded ones before it). */
  readonly orderFullyRefunded: boolean;
  /** Whether this is the last settled succeeded refund of the order (latest `settledAt`, then id): one mail per cancel. */
  readonly isLastSettled: boolean;
  /** Whether an admin cancelled the order (Cancel and refund, BUG-017): `cancelReason admin-cancelled`. */
  readonly cancelledByAdmin: boolean;
  /** The gross of every refund of the order that Stripe confirmed so far, this one included. */
  readonly refundedTotal: Money;
}

/** An unknown, foreign-Market or not succeeded refund is `ordering.refund-not-found`. */
export type RefundNoticeFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.refund-not-found' };

/**
 * The short customer name of one of the seller's own paid seller orders (in-app notices). PERSONAL
 * DATA for the seller member who asked: never logged, stored on a notice, cached or put in an
 * event; rendered as escaped text only.
 */
export interface SellerOrderCustomerName {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly customerShortName: string;
}

export type SellerOrderCustomerNamesFailure = AccessDenied | { readonly code: 'validation.failed' };

/** At most this many delivered seller orders per `myDeliveredSellerOrders` call, newest first. */
export const MAX_DELIVERED_SELLER_ORDERS = 200;

/**
 * One delivered seller order of the signed-in customer, for `reviews` (buyer reviews and ratings
 * package 1; verified buyers only). Ids and the delivery instant: no amount, address or name.
 * `offerIds` are the distinct offers on its lines.
 */
export interface DeliveredSellerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly deliveredAt: Temporal.Instant;
  /** When the order was paid; null when not recorded. Reviews uses it for a "too fast" signal. */
  readonly paidAt?: Temporal.Instant | null;
  readonly offerIds: readonly Id<'Offer'>[];
  /** The buyer collected it themselves (delivery method Pickup). */
  readonly pickup: boolean;
  /**
   * The offers of the lines with units given back by a refund that has not failed (pending or
   * succeeded); a refund of the shipping fee alone names none. Empty when nothing was refunded.
   */
  readonly refundedOfferIds: readonly Id<'Offer'>[];
}

/** The seller health feed's counters for one window. */
export interface SellerOrderHealthCount {
  /** Seller orders whose order was paid in the window. */
  readonly paid: number;
  /** Seller orders marked ready in the window that carry a ready-by promise. */
  readonly ready: number;
  /** Of those, the ones marked ready after the ready-by time. */
  readonly lateReady: number;
  /** Seller orders accepted, or cancelled for want of an answer, in the window, with a target. */
  readonly accepted: number;
  /** Of those, the ones accepted after the target or never. */
  readonly lateAccept: number;
}

/** One open order of the session's seller (`ownOpenOrdersBetween`): no customer, goods or money. */
export interface OwnOpenOrder {
  /** The seller order's reference, as the seller panel shows it. */
  readonly reference: string;
  readonly deliveryMethod: 'pickup' | 'instant' | 'same_day' | 'scheduled';
  readonly deliveryWindow: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  readonly accepted: boolean;
  readonly ready: boolean;
}

export interface OwnOpenOrders {
  /** Oldest payment first. */
  readonly orders: readonly OwnOpenOrder[];
  /** True: the seller has more open orders than one read looks at (1,000). */
  readonly more: boolean;
}

export type OwnOpenOrdersFailure =
  AccessDenied | { readonly code: 'validation.failed' | 'ordering.check-unavailable' };

export type SellerOrderHealthCountsFailure = AccessDenied | { readonly code: 'validation.failed' };

export type SellerOrdersPlacedInFailure = AccessDenied | { readonly code: 'validation.failed' };

export type DeliveredSellerOrdersFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * The facts of one delivered seller order, for promotions' credits on delivery (cashback). Ids,
 * one amount and instants: no name, address or payment detail.
 */
export interface DeliveredSellerOrderFacts {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly customerAccountId: Id<'Account'>;
  readonly currency: string;
  /**
   * The goods of this seller order as charged (unit price × quantity of its lines), without tax
   * and without shipping: a tax-inclusive line has its frozen tax taken out.
   */
  readonly goods: bigint;
  /**
   * The goods given back so far by this seller order's refunds that have not failed (pending ones
   * count), without tax and without shipping; at most `goods`.
   */
  readonly refundedGoods: bigint;
  /**
   * The part of `refundedGoods` given back by refunds that succeeded (a pending one may still
   * fail): what a cashback clawback may count (Hassan L-9). At most `refundedGoods`.
   */
  readonly succeededRefundedGoods: bigint;
  /**
   * What the buyer paid for the goods: the lines after ALL discounts, tax included, without the
   * delivery fee (`goods` is before discounts and without tax). Null when a line's price excludes
   * tax and its tax was never recorded.
   */
  readonly paidGoods: bigint | null;
  /** The refunds that succeeded and gave goods back, as part of `paidGoods`, with their reason. */
  readonly paidGoodsRefunds: readonly PaidGoodsRefund[];
  /**
   * Whether the seller was the customer's exclusive seller when the order was placed: the flag
   * frozen on the seller order's lines at checkout (customers phase 4b).
   */
  readonly exclusiveSeller: boolean;
  readonly placedAt: Temporal.Instant;
  readonly deliveredAt: Temporal.Instant;
}

export type DeliveredSellerOrderFactsFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** Unknown, another Market's, or a seller order of another order: one answer. */
  | { readonly code: 'ordering.order-not-found' }
  /** Not delivered (yet), or placed before its tax was recorded: no amount to give. */
  | { readonly code: 'ordering.facts-unavailable' };

/** At most this many delivered seller orders per `deliveredPaidGoods` page. */
export const MAX_DELIVERED_PAID_GOODS = 200;

/** Delivered seller orders with `from <= deliveredAt < to`, oldest delivery first, after `after`. */
export interface DeliveredPaidGoodsRequest {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  readonly after: DeliveredPaidGoodsCursor | null;
  readonly limit: number;
}

export interface DeliveredPaidGoodsPage {
  readonly items: readonly DeliveredPaidGoods[];
  /** Where the next page starts; null after the last one. */
  readonly next: DeliveredPaidGoodsCursor | null;
}

export type DeliveredPaidGoodsFailure = AccessDenied | { readonly code: 'validation.failed' };

/** The PaymentIntent an order holds (null before checkout created one). */
export interface OrderPaymentRef {
  readonly orderId: string;
  readonly paymentIntentId: string | null;
  /** Store credit paid the whole order: no card was charged, so Stripe took no fee (marketing 3.1c). */
  readonly withoutCard: boolean;
}

/** Its {@link OrderPaymentRef}, and whether the order was ever confirmed. */
export interface OrderPaymentStanding extends OrderPaymentRef {
  /** False: the order still waits for its payment, or ended without one. */
  readonly confirmed: boolean;
}

export type OrderPaymentRefFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' };

/** The most captured payments one page holds. */
export const MAX_CAPTURED_PAYMENTS = 500;

/** Orders placed in `[from, to)` (`from` null: from the first one), by order id after `after`. */
export interface CapturedPaymentsRequest {
  readonly window: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant };
  readonly after: string | null;
  /** 1 to {@link MAX_CAPTURED_PAYMENTS}. */
  readonly limit: number;
}

export interface CapturedPaymentsPage {
  readonly items: readonly OrderPaymentRef[];
  /** The order id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

export type CapturedPaymentsFailure = AccessDenied | { readonly code: 'validation.failed' };

/** An order, and the account whose own paid orders (the newest 20) it is compared with. */
export interface AccountComparisonRequest {
  readonly orderId: string;
  readonly otherAccountId: string;
}

export type { ContactMatch, ContactMatches } from '../domain/contact-match';

/** Stripe's PaymentIntent ids: the order's, and those of the other account's paid orders. */
export interface ComparablePayments {
  readonly order: string | null;
  readonly otherAccount: readonly string[];
}

export type AccountComparisonFailure =
  | AccessDenied
  /** A bad id, or the order is the other account's own. */
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' };

/**
 * What is still open for the calling customer: orders waiting for payment or not yet delivered in
 * every seller order, and refunds still pending. Counts only.
 */
export interface OwnOpenObligations {
  readonly openOrders: number;
  readonly pendingRefunds: number;
}

export type OwnOpenObligationsFailure = AccessDenied;

/**
 * What `payments` (the Stripe webhook receiver) calls. Both methods take the system actor's
 * `CallContext` unchanged and are idempotent: a repeated event changes nothing.
 */
/**
 * What one customer's confirmed orders and succeeded refunds add up to, for the `customers` read
 * model. Amounts in minor units of `currency` (null with no confirmed order). No personal data.
 */
export interface CustomerOrderStats {
  readonly accountId: Id<'Account'>;
  readonly orderCount: number;
  readonly firstOrderAt: Temporal.Instant | null;
  readonly lastOrderAt: Temporal.Instant | null;
  readonly spentMinor: bigint | null;
  readonly currency: string | null;
  readonly refundCount: number;
  readonly refundedMinor: bigint;
}

/** A keyset page of the accounts with a confirmed order, ascending by id. */
export interface CustomerOrderAccounts {
  readonly accountIds: readonly Id<'Account'>[];
}

export type CustomerOrderStatsFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * What one customer's confirmed orders add up to with one seller (customers management phase 3).
 * `spentMinor` is the seller orders' gross less their succeeded refunds (never below zero), in
 * `currency`. No personal data.
 */
export interface CustomerSellerStats {
  readonly sellerId: Id<'Seller'>;
  readonly orderCount: number;
  readonly firstOrderAt: Temporal.Instant;
  readonly lastOrderAt: Temporal.Instant;
  readonly spentMinor: bigint;
  readonly currency: string;
}

/** The newest orders, bought offers and delivery quotes {@link CustomerAudienceFacts} holds at most. */
export const MAX_AUDIENCE_ORDERS = 20;
export const MAX_AUDIENCE_OFFERS = 200;
export const MAX_AUDIENCE_QUOTES = 100;

/**
 * What one customer's confirmed orders of the last year say about which rule-based customer groups
 * they belong to (marketing plan PR 5.2). Newest first, each list cut at its maximum. Ids and
 * instants only: no amount, no address, no personal data.
 */
export interface CustomerAudienceFacts {
  /** When each of the newest orders was confirmed. */
  readonly orderedAt: readonly Temporal.Instant[];
  /** Each offer bought, once, with its newest order. */
  readonly offers: readonly {
    readonly offerId: Id<'Offer'>;
    readonly orderedAt: Temporal.Instant;
  }[];
  /** The delivery quotes charged on the newest orders (a pickup has none). */
  readonly deliveryQuotes: readonly {
    readonly quoteId: string;
    readonly orderedAt: Temporal.Instant;
  }[];
}

/** The most seller orders one page of {@link OrderingFacade.sellerCustomerOrders} holds. */
export const MAX_SELLER_CUSTOMER_ORDERS = 100;

/** One of the seller's own paid seller orders of a customer: ids, money and fulfilment only. */
export interface SellerCustomerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly paidAt: Temporal.Instant;
  readonly total: Money;
  readonly fulfilment: 'to-ship' | 'shipped' | 'delivered';
  readonly deliveredAt: Temporal.Instant | null;
}

export interface SellerCustomerOrders {
  readonly items: readonly SellerCustomerOrder[];
  readonly total: number;
}

export type SellerCustomerOrdersFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * Where one of the signed-in customer's own orders stands, for the buyer assistant's
 * `order_status` tool (stage 4): the status, when it was placed and the stage of each seller's
 * part with the public store name. Never an amount, an address, a pickup code, a tracking link,
 * a line or a payment detail.
 */
export interface OwnOrderStatus {
  readonly orderId: Id<'Order'>;
  /** The reference people see (`MP-7K3D-9QXA`). */
  readonly reference: string;
  /** `cancelled` also for a paid order an admin cancelled. */
  readonly status: 'pending-payment' | 'confirmed' | 'cancelled';
  readonly placedAt: Temporal.Instant;
  readonly parts: readonly {
    readonly sellerId: Id<'Seller'>;
    readonly storeName: string | null;
    /** Null for a part of an order nobody paid. */
    readonly stage:
      | 'awaiting-acceptance'
      | 'preparing'
      | 'ready'
      | 'shipped'
      | 'delivered'
      | 'rejected'
      | 'expired'
      | 'cancelled'
      | null;
    readonly deliveryMethod: string;
  }[];
}

export type OwnOrderStatusesFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** A read failed: the caller fails closed and guesses nothing. */
  | { readonly code: 'ordering.unavailable' };

export interface OrderingFacade {
  /**
   * The signed-in customer's own newest orders (at most 5 of the newest 20), or the one among
   * them with `reference`, as {@link OwnOrderStatus} (rule `own-resources`; the account comes from
   * the session only). Another buyer's reference answers like an unknown one: an empty list.
   * Read only. In-process.
   */
  ownOrderStatuses(
    context: CallContext,
    request: { readonly reference: string | null },
  ): Promise<Result<readonly OwnOrderStatus[], OwnOrderStatusesFailure>>;

  /** Rule `system`: one customer's confirmed-order totals per seller (customers phase 3). */
  customerSellerStats(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<readonly CustomerSellerStats[], CustomerOrderStatsFailure>>;

  /** Rule `system`: when, what and where to one customer ordered in the last year (ids only). */
  customerAudienceFacts(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerAudienceFacts, CustomerOrderStatsFailure>>;

  /**
   * Rule `permissions [ordering.seller-order.view]`: a page of the calling seller's own paid
   * seller orders of one customer, newest first (`pageSize` 1 to 100). The seller comes from the
   * session. The account id is what `customers` resolved from the seller's own customer code and
   * is never answered back.
   */
  sellerCustomerOrders(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly page: number;
      readonly pageSize: number;
    },
  ): Promise<Result<SellerCustomerOrders, SellerCustomerOrdersFailure>>;

  /** Rule `system`: the customers read model's order totals for one account. */
  customerOrderStats(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerOrderStats, CustomerOrderStatsFailure>>;

  /** Rule `system`: accounts with a confirmed order after `after` (null: from the start), at most `limit` (1 to 500). */
  customerOrderAccounts(
    context: CallContext,
    request: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<CustomerOrderAccounts, CustomerOrderStatsFailure>>;

  /**
   * The card holds the money. Commits the stock, then captures, then confirms the order; if the
   * stock is gone or the amount differs the authorisation is voided and the order cancelled.
   * Call it for `payment_intent.amount_capturable_updated` of a card payment on the MondaPac page,
   * with the PaymentIntent read again from the provider.
   */
  confirmPayment(
    context: CallContext,
    payment: AuthorisedPayment,
  ): Promise<Result<'confirmed' | 'already-confirmed' | 'voided', PaymentFailure>>;

  /**
   * The payment failed for good (`payment_intent.payment_failed` or `payment_intent.canceled`
   * with nothing held; cause `payment-failed`). A pending order is cancelled and its stock hold
   * released; a settled order is left alone. Cause `expired` is still accepted; since the hosted
   * page is gone (hold-without-card PR5) no event sends it, and the safety sweep expires orders.
   * Do not call it for a single failed card attempt: the customer may retry on the same page.
   */
  cancelPayment(
    context: CallContext,
    request: { readonly orderId: string; readonly cause: 'expired' | 'payment-failed' },
  ): Promise<Result<'cancelled' | 'ignored', PaymentFailure>>;

  /**
   * The orders whose card payment nobody told us about, each taken for this caller alone (its next
   * turn is set). Read the PaymentIntent from the provider and answer with `confirmPayment` or
   * `cancelPayment`; do nothing while the buyer can still finish it. Rule `system`. Ids only.
   */
  claimUnconfirmedPayments(
    context: CallContext,
  ): Promise<Result<readonly UnconfirmedPayment[], AccessDenied>>;

  /**
   * The paid order behind an `ordering.order-paid.v1` event, for the order emails. Rule
   * `system`. An unknown, foreign-Market or not-yet-paid order is `ordering.order-not-found`.
   */
  orderNotice(
    context: CallContext,
    orderId: string,
  ): Promise<Result<OrderNotice, OrderNoticeFailure>>;

  /**
   * How many paid orders of each of these sellers wait for its answer now, for the phone
   * notification (Web Push): numbers only. Rule `system`; at most 100 sellers.
   */
  waitingOrderCounts(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, number>, AccessDenied>>;

  /**
   * The shipment behind an `ordering.order-shipped.v1` event, for the "Shipped" email. Rule
   * `system`.
   */
  shipmentNotice(
    context: CallContext,
    request: { readonly orderId: string; readonly sellerOrderId: string },
  ): Promise<Result<ShipmentNotice, ShipmentNoticeFailure>>;

  /**
   * The succeeded refund behind an `ordering.refund-succeeded.v1` event, for the customer's refund
   * email. Rule `system`.
   */
  refundNotice(
    context: CallContext,
    request: { readonly orderId: string; readonly refundId: string },
  ): Promise<Result<RefundNotice, RefundNoticeFailure>>;

  /**
   * The PaymentIntent the order itself holds, for the dispute consumer of `commission-payouts`.
   * Rule `system`. An unknown or foreign-Market order is `ordering.order-not-found`.
   */
  orderPaymentRef(
    context: CallContext,
    orderId: string,
  ): Promise<Result<OrderPaymentStanding, OrderPaymentRefFailure>>;

  /**
   * The orders whose payment was captured, cancelled or refunded later included, with the
   * PaymentIntent each holds: for payments' history of Stripe fees. Rule `system`. Ids only.
   */
  capturedPayments(
    context: CallContext,
    request: CapturedPaymentsRequest,
  ): Promise<Result<CapturedPaymentsPage, CapturedPaymentsFailure>>;

  /**
   * Whether an order's delivery address and phone are those of another account's paid orders (R16:
   * the check of a friend referral). Rule `system`. The contacts themselves are never answered.
   */
  compareOrderContact(
    context: CallContext,
    request: AccountComparisonRequest,
  ): Promise<Result<ContactMatches, AccountComparisonFailure>>;

  /** The payments of the same two sides, for payments' card comparison. Rule `system`; ids only. */
  comparablePayments(
    context: CallContext,
    request: AccountComparisonRequest,
  ): Promise<Result<ComparablePayments, AccountComparisonFailure>>;

  /**
   * The facts of one delivered seller order (rule `system`), for promotions' credits on delivery
   * (customers phase 4c). See {@link DeliveredSellerOrderFacts}.
   */
  deliveredSellerOrderFacts(
    context: CallContext,
    request: { readonly orderId: string; readonly sellerOrderId: string },
  ): Promise<Result<DeliveredSellerOrderFacts, DeliveredSellerOrderFactsFailure>>;

  /**
   * A page of the Market's delivered seller orders with what the buyer paid for the goods (rule
   * `system`), for the nightly compare of the buyer club's counted orders. In-process only.
   */
  deliveredPaidGoods(
    context: CallContext,
    request: DeliveredPaidGoodsRequest,
  ): Promise<Result<DeliveredPaidGoodsPage, DeliveredPaidGoodsFailure>>;

  /**
   * The short customer name of each of the seller's own paid seller orders asked for, for the
   * seller's order notices (read at render time; a notice stores no name). Rule `permissions
   * [ordering.seller-order.view]`, seller scope; a name shows only while the member also holds
   * `identity.customer-short-name.view`. Another shop's, unknown, unpaid and nameless seller
   * orders are absent. At most 100 ids.
   */
  sellerOrderCustomerNames(
    context: CallContext,
    sellerOrderIds: readonly string[],
  ): Promise<Result<readonly SellerOrderCustomerName[], SellerOrderCustomerNamesFailure>>;

  /**
   * The calling customer's own open orders and pending refunds, as counts (rule `own-resources`,
   * customers only; the account is the session's), for account deletion's blocker check. Returns,
   * disputes and chargebacks have no module yet, so they are not counted here.
   */
  ownOpenObligations(
    context: CallContext,
  ): Promise<Result<OwnOpenObligations, OwnOpenObligationsFailure>>;

  /**
   * The same counts for one customer account, for the system actor only (rule `system`): the
   * account deletion job re-checks a due request before it erases the account.
   */
  openObligationsOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<OwnOpenObligations, OwnOpenObligationsFailure>>;

  /**
   * The same counts for one customer account, asked by an admin's deletion request for a buyer
   * (customers package 5c). Rule `own-resources`: a platform admin that is not acting as a seller,
   * any other caller `access.denied`; the calling use case holds the permission.
   */
  adminOpenObligationsOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<OwnOpenObligations, OwnOpenObligationsFailure>>;

  /**
   * The customer account that placed an order, by the order's id, for the admin Customers search
   * (customers management phase 2b). Rule `permissions [ordering.order.view]`, a platform admin not
   * acting as a seller. Unknown, malformed and another Market's ids are `ordering.order-not-found`.
   * `paid`: the order's payment was taken (an apology coupon is given for a paid order only).
   */
  adminOrderAccountOf(
    context: CallContext,
    orderId: string,
  ): Promise<
    Result<
      { readonly accountId: Id<'Account'>; readonly paid: boolean },
      | AccessDenied
      | { readonly code: 'access.unavailable' }
      | { readonly code: 'ordering.order-not-found' }
    >
  >;

  /**
   * One customer's orders as payments (state, payment state, amount, the provider's payment id,
   * created), filtered, sorted and paged, with the captured totals per currency ("Paid"). For the
   * customer page's Payments section in `payments` (customers management phase 2b). Rule
   * `permissions [payments.customer-payment.view]`, a platform admin not acting as a seller.
   */
  adminCustomerPayments(
    context: CallContext,
    request: CustomerPaymentsRequest,
  ): Promise<Result<CustomerPaymentsPage, AdminCustomerPaymentsFailure | AccessDenied>>;

  /**
   * The ids of one customer's orders, newest first, at most `limit` (1 to 10,001), for the
   * customer page's Disputes section in `payments`. Same rule as `adminCustomerPayments`.
   */
  adminCustomerOrderIds(
    context: CallContext,
    request: { readonly accountId: Id<'Account'>; readonly limit: number },
  ): Promise<Result<readonly Id<'Order'>[], AdminCustomerPaymentsFailure | AccessDenied>>;

  /**
   * The signed-in customer's own seller orders whose fulfilment is `delivered`, delivered at or
   * after `deliveredSince`, newest delivery first, at most {@link MAX_DELIVERED_SELLER_ORDERS}.
   * With `sellerOrderId` only that seller order (the customer's own, else an empty list). Rule
   * `own-resources`; the caller passes the customer's `CallContext` unchanged, so another
   * customer's orders can never be asked for. A refunded order is still listed (a refund does
   * not take the right to review); an order cancelled before shipping never is. In-process only.
   */
  myDeliveredSellerOrders(
    context: CallContext,
    request: { readonly deliveredSince: Temporal.Instant; readonly sellerOrderId?: string },
  ): Promise<Result<readonly DeliveredSellerOrder[], DeliveredSellerOrdersFailure>>;

  /**
   * The seller health feed (rule `system`): for each window `[from, to)` (at most 8, in the
   * order given) the seller orders paid in it, the ones marked ready in it that carry a promise,
   * and the late ones, and the ones accepted in it (or cancelled for want of an answer) against an
   * acceptance target, and the late ones, in one read. The caller works the windows out in the seller's own zone
   * (ADR-0005). Counters only. A seller with too many orders in the span fails the call.
   */
  sellerHealthCounts(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<Result<readonly SellerOrderHealthCount[], SellerOrderHealthCountsFailure>>;

  /**
   * `ownOpenOrdersBetween` (ADR-0064 decision 9): the open orders of the session's own seller that
   * may still need it between two instants, for the list `sellers` has confirmed before a store
   * closes for days. Rule `own-resources`; the caller passes the seller's `CallContext` unchanged,
   * so another seller's orders can never be asked for. The Market's grace being unreadable is
   * `ordering.check-unavailable`, never an empty list.
   */
  ownOpenOrdersBetween(
    context: CallContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<Result<OwnOpenOrders, OwnOpenOrdersFailure>>;

  /**
   * How many paid orders of one seller were placed in the spans (half-open, at most 50), for the
   * admin who prepares a tax registration change (ADR-0073 decision 2.7). Rule
   * `permissions [sellers.tax-registration.manage]`; the caller passes the admin's `CallContext`
   * unchanged. One number: no order, customer or amount.
   */
  sellerOrdersPlacedIn(
    context: CallContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<Result<number, SellerOrdersPlacedInFailure>>;

  /**
   * When the first paid order of each of at most 100 sellers that was not cancelled was paid; a seller
   * without one is absent. Rule `system`: the job of `sellers` counts the days without a payout account
   * from it (lawyer's answer 8). Never inside a unit.
   */
  firstPaidOrders(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<string, Temporal.Instant>,
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;
}

/** Nest token of the {@link OrderingFacade}, provided and exported by `OrderingModule`. */
export const ORDERING_FACADE = Symbol('ORDERING_FACADE');
