import type { DeliveryDelay } from '../shared/delivery-delay.ts';
// Answers of GET ordering/admin/orders and GET ordering/admin/orders/:orderId, and the bodies of
// the order page's actions (apps/api admin-orders.controller.ts): cancel and refund, a refund of
// one seller order, and internal notes. The API adds names (product, variant label, shop, and the
// customer for admins holding identity.customer-account.view); any of them can be null, and the
// panel then falls back to the short id.

export const VIEW_PERMISSION = 'ordering.order.view';
/** Refund a seller order, or cancel and refund a whole paid order (protected). */
export const REFUND_PERMISSION = 'ordering.order.refund';
/** Write an internal note (reading needs only the view key). */
export const NOTE_PERMISSION = 'ordering.order.note';
/** Issue a new pickup code for a ready pickup part (BUG-016). */
export const DELIVERY_REBOOK_PERMISSION = 'ordering.order.delivery-rebook';
export const DELIVERY_CHECK_PERMISSION = 'ordering.order.delivery-check';
export const PICKUP_REISSUE_PERMISSION = 'ordering.order.pickup-code-reissue';

export const STATUSES = ['pending-payment', 'confirmed', 'cancelled'] as const;
/** The filter: one status, or every order. */
export type StatusFilter = (typeof STATUSES)[number] | 'all';
export const FILTERS: readonly StatusFilter[] = ['all', ...STATUSES];

export const FULFILMENTS = ['to-ship', 'shipped', 'delivered'] as const;
export const DELIVERY_METHODS = ['pickup', 'instant', 'same_day', 'scheduled'] as const;
export const PAYMENT_STATES = ['none', 'authorised', 'captured', 'voided'] as const;
export const CANCEL_REASONS = [
  'expired',
  'payment-failed',
  'stock-unavailable',
  'superseded',
  'provider-failed',
  'discount-changed',
  'admin-cancelled',
  'customer-cancelled',
  'seller-rejected',
  'acceptance-expired',
  'not-ready-in-time',
  'not-collected',
  'cancelled-in-parts',
] as const;

export interface Money {
  /** Minor units as a decimal string. */
  readonly amount: string;
  readonly currency: string;
}

/** Whether an amount is more than zero (a discount row is shown only then). */
export const isPositive = (money: Money | undefined): money is Money =>
  money !== undefined && /^[0-9]+$/u.test(money.amount) && BigInt(money.amount) > 0n;

export interface OrderLine {
  readonly lineId: string;
  readonly offerId: string;
  readonly variantId: string;
  readonly quantity: number;
  readonly unitPrice: Money;
  /** The unit price times the quantity, before any discount. */
  readonly lineAmount: Money;
  /** The discount on the line (promotions), frozen at placement; zero without one. */
  readonly discount: Money;
  readonly taxInclusive: boolean;
  /** The tax rate in basis points frozen at placement; null on orders from before tax was recorded. */
  readonly taxRateBps: number | null;
  /** The tax of the line (inside lineAmount when taxInclusive); null when not recorded. */
  readonly tax: Money | null;
  /** Seller text; null when unknown. */
  readonly productName: string | null;
  /** Null when the Variant has no label or it is unknown. */
  readonly variantLabel: string | null;
  /** The product and its first clean published photo (thumbnail only); null when unknown. */
  readonly productId?: string | null;
  readonly primaryImageId?: string | null;
}

export interface SellerPart {
  /** The seller order's id (the refund route). */
  readonly sellerOrderId: string;
  /** The seller order's reference (`MP-7K3D-9QXA-2`): the order's plus its place. */
  readonly reference: string;
  readonly sellerId: string;
  /** The seller's public store name; null when unknown. */
  readonly storeName: string | null;
  /** The goods before discounts. */
  readonly subtotal: Money;
  readonly shipping: Money;
  /** The sum of the lines' discounts; zero without any. */
  readonly discount: Money;
  /** The discount on the delivery fee; zero without one. */
  readonly shippingDiscount: Money;
  /**
   * The delivery fee as paid, tax included: the most a refund gives back of it. Null on an older
   * order whose delivery tax was not recorded (its fee is not refunded here).
   */
  readonly shippingGross: Money | null;
  /** The tax of the seller's lines; null when not recorded. */
  readonly tax: Money | null;
  readonly total: Money;
  readonly fulfilment: string;
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  readonly shippedAt: string | null;
  readonly deliveredAt: string | null;
  /** How the customer chose to receive this part, at checkout. */
  readonly deliveryMethod: string;
  /** The customer's window (scheduled delivery only), UTC instants. */
  readonly deliveryWindowStart: string | null;
  readonly deliveryWindowEnd: string | null;
  /** When the seller accepted the paid part; null while it waits for the answer. */
  readonly acceptedAt: string | null;
  /** When the seller marked the part ready; null until then. */
  readonly readyAt: string | null;
  /** A delivery problem the platform must look at (carrier trouble); null when none. */
  readonly deliveryAttention: string | null;
  /** When an admin cancelled the order (Cancel and refund); null otherwise. Final. */
  readonly cancelledAt: string | null;
  readonly lines: readonly OrderLine[];
}

/** Personal data. The whole object is null when unknown or without the customer-view key. */
export interface OrderCustomer {
  /** Null when the customer gave no name. */
  readonly displayName: string | null;
  readonly email: string;
}

export interface AdminOrder {
  readonly orderId: string;
  /** The order's reference as people see it (`MP-7K3D-9QXA`); unique in the Market. */
  readonly reference: string;
  readonly status: string;
  readonly cancelReason: string | null;
  readonly paymentState: string;
  readonly total: Money;
  /** The parts of the total paid with store credit and by card; absent from an older API. */
  readonly storeCredit?: Money;
  readonly cardAmount?: Money;
  /** The tax of the order; null when not recorded (orders from before tax was recorded). */
  readonly tax: Money | null;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly cancelledAt: string | null;
  readonly payBy: string | null;
  readonly sellerOrders: readonly SellerPart[];
  readonly accountId: string;
  readonly customer: OrderCustomer | null;
  readonly paymentIntentId: string | null;
  /** The tax rate version in force at placement; null for the Market's built-in rates. */
  readonly taxStrategyId: string | null;
}

/** The row actions the API names (`actions` of a list row); an id this panel does not know is ignored. */
export const ROW_ACTIONS = [
  'open',
  'print-document',
  'copy-number',
  'add-note',
  'refund',
  'cancel',
] as const;
export type RowAction = (typeof ROW_ACTIONS)[number];

/** One seller part of a list row, as the Sellers column shows it (GET ordering/admin/orders `parts`). */
export interface AdminOrderPart {
  readonly sellerOrderId: string;
  readonly reference: string;
  readonly sellerId: string;
  /** Seller text; null when unknown. */
  readonly storeName: string | null;
  /** Where the part stands; null for a part of an order nobody paid. A word this panel does not know reads as Unknown. */
  readonly stage: string | null;
  readonly deliveryMethod: string;
  readonly deliveryAttention: string | null;
  /** The platform's fallback fleet cost passed the cap and the part is still open. */
  readonly costOverCap: boolean;
  /** The seller's deadline to answer, while the part awaits it. */
  readonly acceptBy: string | null;
  /** When the platform cancels a ready pickup nobody collected. */
  readonly collectBy: string | null;
}

/** One row of the list: the order and what the caller may run on it. */
export interface AdminOrderRow extends AdminOrder {
  /** Every seller part in order position. */
  readonly parts: readonly AdminOrderPart[];
  /** The soonest of the parts' accept-by and collect-by; null when none is open. */
  readonly nextDeadline: string | null;
  readonly actions: readonly string[];
}

export interface OrderCounts {
  readonly pendingPayment: number;
  readonly confirmed: number;
  readonly cancelled: number;
}

/** The groups and chips of the Orders list (design "Shipments and Orders", section 3). */
export const STAGE_GROUPS = ['needs-action', 'in-progress', 'closed'] as const;
export const STAGE_CHIPS = [
  'awaiting-acceptance',
  'pickup-waiting',
  'courier-problems',
  'cost-over-cap',
  'awaiting-payment',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type StageChip = (typeof STAGE_CHIPS)[number];

/** Orders per group, chip and `all`; an order is counted in every stage it matches. */
export type OrderStageCounts = Readonly<
  Record<(typeof STAGE_GROUPS)[number] | StageChip | 'all', number>
>;

export interface AdminOrderPage {
  readonly orders: readonly AdminOrderRow[];
  readonly nextCursor: string | null;
  /** The Market's orders per status, whatever the filter. */
  readonly counts: OrderCounts;
  /** The Market's orders per group and chip, whatever the filter. */
  readonly stages: OrderStageCounts;
  /** `pages` mode only: the orders matching the filter. */
  readonly total: number | null;
  readonly paging: 'pages' | 'prev-next' | null;
  readonly hasNext: boolean;
  readonly page: number | null;
  readonly pageSize: number | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
}

/** The reasons an admin may give (apps/api domain/refund.ts ADMIN_REFUND_REASONS). */
export const ADMIN_REFUND_REASONS = [
  'not-received',
  'damaged',
  'wrong-item',
  'not-as-described',
  'seller-cancelled',
  'other',
] as const;
/**
 * Every stored reason (REFUND_REASONS): an admin's; the seller's `item-unavailable` and
 * `seller-rejected`; the buyer's `customer-cancelled`; the platform's `acceptance-expired`,
 * `not-ready-in-time` and `not-collected` (seller accept flow).
 */
export const REFUND_REASONS = [
  ...ADMIN_REFUND_REASONS,
  'item-unavailable',
  'seller-rejected',
  'customer-cancelled',
  'acceptance-expired',
  'not-ready-in-time',
  'not-collected',
] as const;
export const LOSS_BEARERS = ['seller', 'platform'] as const;
export const LOSS_REASON_CODES = [
  'platform-error',
  'carrier-loss',
  'seller-unrecoverable',
  'fraud-loss',
  'goodwill',
  'other',
] as const;
export const REFUND_STATES = ['pending', 'succeeded', 'failed'] as const;

export interface RefundLine {
  readonly orderLineId: string;
  readonly quantity: number;
  readonly amount: Money;
  readonly tax: Money;
}

export interface Refund {
  readonly refundId: string;
  readonly sellerOrderId: string;
  /** pending (Stripe has not answered; retried by the worker), succeeded or failed. */
  readonly state: string;
  readonly reason: string;
  readonly lossBearer: string;
  readonly lossReasonCode: string | null;
  readonly amount: Money;
  /** The part of the amount that goes back as store credit; absent from an older API. */
  readonly storeCredit?: Money;
  readonly tax: Money;
  readonly shipping: { readonly amount: Money; readonly tax: Money } | null;
  readonly lines: readonly RefundLine[];
  readonly requestedAt: string;
  readonly settledAt: string | null;
  readonly creditNoteId: string | null;
}

/** The order page's answer: the order with its refunds and the Market's refund switch. */
/** The fleet-cost card of a part whose booking another fleet than the charged one holds. */
export interface PartFleetCost {
  readonly chargedFleet: string;
  readonly bookedFleet: string;
  readonly chargedQuote: Money;
  /** The booked fleet's price; null when it could not be read. */
  readonly bookedPrice: Money | null;
  /** What the platform absorbs; null when the booked price is. */
  readonly absorbed: Money | null;
  readonly capMinor: number;
  readonly overCap: boolean;
}

/** What the courier says it charged the platform, by kind; null for a kind without a charge. */
export interface PartCourierCharges {
  readonly delivery: Money | null;
  readonly waiting: Money | null;
  readonly cancellation: Money | null;
  /** Below zero. */
  readonly credit: Money | null;
  /** The couriers that were replaced. */
  readonly replaced: Money | null;
  readonly total: Money;
  /** The courier quote the buyer was charged for. */
  readonly quote: Money | null;
  readonly overCap: boolean;
}

/** The courier of one seller part (GET ordering/admin/orders/:id/delivery `parts`). */
export interface PartDelivery {
  readonly sellerOrderId: string;
  readonly fleet: string;
  /** booked | picked-up | delivered | exception | cancelled; a word this panel does not know reads as booked. */
  readonly progress: string;
  /** The carrier's last raw status code; null when it was not of a safe shape. */
  readonly carrierStatus: string | null;
  /** The fleet's own id of the delivery. */
  readonly carrierReference: string;
  readonly trackingUrl: string | null;
  readonly proofOfDelivery: boolean;
  /** How it was handed over, when the fleet says so; absent from an older API. */
  readonly proof?: {
    /** `pin`, `photo`, or null when it was handed over without either. */
    readonly method: string | null;
    readonly attempt: number;
    readonly temperatureCelsius: number | null;
    readonly recordedAt: string | null;
  } | null;
  /** The last delay the fleet reported; it stays once the delivery is over. */
  readonly delay?: DeliveryDelay | null;
  readonly bookedAt: string;
  /** When the platform recorded the last change (not the carrier's own event time). */
  readonly updatedAt: string;
  readonly lastPolledAt: string | null;
  readonly fleetCost: PartFleetCost | null;
  readonly feesPaid: Money | null;
  /** Absent from an API older than the charges. */
  readonly charges?: PartCourierCharges | null;
}

/** The answer of the order's delivery route. */
export interface OrderDelivery {
  /** False when the admin may not see carrier detail, or shipping failed: never "no courier". */
  readonly available: boolean;
  readonly parts: readonly PartDelivery[];
}

export interface AdminOrderDetail extends AdminOrder {
  readonly refunds: readonly Refund[];
  /** tax.refundCredit.enabled: off, the page offers no refund or cancel. */
  readonly refundsEnabled: boolean;
}

export interface CancelAnswer {
  readonly orderId: string;
  readonly refunds: readonly Refund[];
}

export interface AdminNote {
  readonly noteId: string;
  /** Null when the customer's account was erased (the text went with their key). */
  readonly body: string | null;
  readonly authorAccountId: string;
  readonly authorName: string | null;
  readonly byYou: boolean;
  readonly createdAt: string;
}
