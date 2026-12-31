import type { OpenSellerOrder } from '../../domain/open-between';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionTax,
  Fulfilment,
  OrderLine,
  OrderState,
  OrderStatus,
  PaymentState,
  RejectReason,
  SellerOrder,
} from '../../domain/order';
import type {
  OrderStatusCounts,
  OwnOrderTabCounts,
  SellerOrderCounts,
} from '../../domain/order-views';
import type { AcceptRecord, ReadyRecord } from '../../domain/seller-health-counts';
import type { OrderReferenceCode, OrderReferenceMatch } from '../../domain/order-reference';
import type { DeliveryAttention, DeliveryMethod } from '../../domain/delivery-method';
import type { CancelKind } from '../../domain/order';
import type { DeliveredPaidGoods, DeliveredPaidGoodsCursor } from '../../domain/paid-goods';
import type { OrderStage, OrderStageCounts } from '../../domain/fulfilment-stage';

/** Newest first; the cursor is the last row of the previous page. */
export interface OrderPage {
  readonly limit: number;
  readonly after: { readonly createdAt: Temporal.Instant; readonly id: Id<'Order'> } | null;
}

/** The admin list's filters; null keeps every order. */
export interface OrderFilter {
  readonly status: OrderStatus | null;
  /**
   * An order id or a seller order id, matched exactly, or an order reference (with a seller part,
   * the order holding that part).
   */
  readonly reference: OrderReferenceMatch | null;
  readonly paymentState: PaymentState | null;
  /**
   * Keeps orders that have a seller order of this seller (and this fulfilment, when set). This,
   * `fulfilment`, `deliveryMethod`, `attention`, `cancelKind` and the paid and shipped ranges are
   * conditions on ONE part: an order matches only when a single seller order meets them all (and
   * the stage's own part condition), never two different ones.
   */
  readonly sellerId: Id<'Seller'> | null;
  readonly fulfilment: Fulfilment | null;
  /** The Orders chip or group (see `ORDER_STAGES`); absent or null keeps every order. */
  readonly stage?: OrderStage | null;
  readonly deliveryMethod?: DeliveryMethod | null;
  /** `any`: a part that needs an admin; or one attention code. */
  readonly attention?: DeliveryAttention | 'any' | null;
  /** Who cancelled the part (cancelled seller orders only). */
  readonly cancelKind?: CancelKind | null;
  /** The part was paid at or after `paidFrom`, before `paidTo`. */
  readonly paidFrom?: Temporal.Instant | null;
  readonly paidTo?: Temporal.Instant | null;
  /** The part was shipped at or after `shippedFrom`, before `shippedTo`. */
  readonly shippedFrom?: Temporal.Instant | null;
  readonly shippedTo?: Temporal.Instant | null;
  /** Keeps the orders one customer placed (the customer page's Orders tab); absent keeps all. */
  readonly accountId?: Id<'Account'> | null;
  /** Placed at or after `from` and before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  /**
   * The free-text search, already resolved by the owning modules: keeps orders placed by one of
   * these accounts or holding a part of one of these sellers. Empty lists keep no order. Null
   * keeps every order.
   */
  readonly parties: {
    readonly accountIds: readonly Id<'Account'>[];
    readonly sellerIds: readonly Id<'Seller'>[];
  } | null;
}

/** What the Orders list shows of a part that the order does not carry. */
export interface PartFacts {
  readonly refundedInFull: boolean;
  readonly autoCancelApplies: boolean;
  /** Shipping booked a fleet over the Market's cap and the part is still open. */
  readonly costOverCap: boolean;
}

/** The sort of an offset page; ties break on the order id in the same direction. */
export interface OrderSort {
  /**
   * `accept-by`: the soonest open acceptance deadline of the order's parts (the Awaiting acceptance
   * queue); `ready`: the oldest ready pickup part (the Pickup waiting queue). Orders without one
   * come last either way.
   */
  readonly key: 'created' | 'total' | 'accept-by' | 'ready';
  readonly direction: 'asc' | 'desc';
}

/** The seller list's stage filters (seller accept flow); see `SellerOrderFilter.stage`. */
export const SELLER_LIST_STAGES = ['awaiting-acceptance', 'preparing', 'ready', 'closed'] as const;
export type SellerListStage = (typeof SELLER_LIST_STAGES)[number];

/** The seller list's filter; null keeps every paid seller order. */
export interface SellerOrderFilter {
  readonly fulfilment: Fulfilment | null;
  /**
   * One stage of the seller accept flow, narrower than a fulfilment step: `awaiting-acceptance`
   * (to ship, not accepted, not cancelled), `preparing` (accepted, not ready, not cancelled),
   * `ready` (ready, not handed over, not cancelled) or `closed` (cancelled: rejected, expired or
   * cancelled by an admin or the buyer). Absent or null: no stage narrowing.
   */
  readonly stage?: SellerListStage | null;
  /** A seller order id or its order id, matched exactly, or an order reference (seller part optional). */
  readonly reference?: OrderReferenceMatch | null;
  /** Only the seller orders of this customer (the seller's customer page); absent or null: every customer. */
  readonly accountId?: Id<'Account'> | null;
  /** Paid at or after `from` and before `to`; null keeps every payment time. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
}

/** The sort of a seller's offset page; ties break on the seller order id in the same direction. */
export interface SellerOrderSort {
  readonly key: 'paid' | 'total';
  readonly direction: 'asc' | 'desc';
}

/** A seller's page of paid seller orders, newest payment first. */
export interface SellerOrderPage {
  readonly limit: number;
  readonly after: { readonly confirmedAt: Temporal.Instant; readonly id: Id<'SellerOrder'> } | null;
}

/** One seller order with what the seller needs from its order; only paid orders are read. */
export interface SellerOrderRecord {
  readonly sellerOrder: SellerOrder;
  readonly orderId: Id<'Order'>;
  /** The order's reference: with the seller order's position it makes the seller order's. */
  readonly orderReference: OrderReferenceCode;
  /** The customer's account, whose key seals {@link shipToSealed}. */
  readonly accountId: Id<'Account'>;
  /** The order's sealed delivery address; null on orders placed before it was recorded. */
  readonly shipToSealed: string | null;
  readonly currency: string;
  readonly confirmedAt: Temporal.Instant;
  /** The tax on the commission the order froze; null: none. */
  readonly commissionTax: CommissionTax | null;
  readonly lines: readonly OrderLine[];
}

/** What `deliveredSellerOrdersOf` answers for one seller order. */
export interface DeliveredSellerOrderRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly deliveredAt: Temporal.Instant;
  /** When the order was paid; null when not recorded. */
  readonly paidAt?: Temporal.Instant | null;
  readonly offerIds: readonly Id<'Offer'>[];
  /** Delivery method `pickup`. */
  readonly pickup: boolean;
  /** Offers of the lines with refunded units (a refund not failed). */
  readonly refundedOfferIds: readonly Id<'Offer'>[];
}

/**
 * What the seller health feed reads for a span of instants: when the seller's orders were paid and
 * which were marked ready. The use case buckets them into the windows asked for.
 */
export interface SellerHealthRows {
  /** Payment times of the seller's seller orders paid in the span (confirmed orders only). */
  readonly paidAt: readonly Temporal.Instant[];
  /** Seller orders of the seller marked ready in the span (confirmed orders only). */
  readonly ready: readonly ReadyRecord[];
  /**
   * Seller orders of the seller with an acceptance target, accepted in the span or cancelled in it
   * for want of an answer (whatever the order's status since).
   */
  readonly accept: readonly AcceptRecord[];
}

/**
 * The store of orders, seller orders and order lines (ordering.orders and its children). Every
 * method runs in the open unit of the use case, through the Market-scoped client.
 */
/** What an account's confirmed orders and succeeded refunds add up to (customers read model). */
export interface AccountOrderTotals {
  readonly orderCount: number;
  readonly firstConfirmedAt: Temporal.Instant | null;
  readonly lastConfirmedAt: Temporal.Instant | null;
  /** Sum of the confirmed orders' totals, minor units; null when there is none. */
  readonly spentMinor: bigint | null;
  /** The currency of the account's latest confirmed order; null when there is none. */
  readonly currency: string | null;
  readonly refundCount: number;
  readonly refundedMinor: bigint;
}

/** What an account's confirmed orders add up to with one seller (the seller's customers read model). */
export interface AccountSellerTotals {
  readonly sellerId: Id<'Seller'>;
  readonly orderCount: number;
  readonly firstConfirmedAt: Temporal.Instant;
  readonly lastConfirmedAt: Temporal.Instant;
  /** Sum of the seller orders' totals, minor units of `currency`. */
  readonly grossMinor: bigint;
  /** Sum of the refunds of those seller orders that succeeded. */
  readonly refundedMinor: bigint;
  /** The currency of the latest of those orders. */
  readonly currency: string;
}

/** One confirmed order as the audience facts read it: ids and an instant. */
export interface RecentPurchase {
  readonly confirmedAt: Temporal.Instant;
  readonly offerIds: readonly Id<'Offer'>[];
  readonly deliveryQuoteIds: readonly string[];
}

export interface PaymentToFinish {
  readonly orderId: Id<'Order'>;
  /** The worker's tries so far. */
  readonly attempts: number;
}

/** A {@link PaymentToFinish} of which only its PaymentIntent is known. */
export interface PaymentToConfirm extends PaymentToFinish {
  readonly paymentIntentId: string;
}

/** What a claim of an order's payment found. */
export type PaymentClaim =
  | { readonly kind: 'claimed' }
  /** Another payment of the same cart is being taken now, or the order is settled: look again later. */
  | { readonly kind: 'wait' }
  /** Another order paid for the same cart. */
  | { readonly kind: 'paid'; readonly by: OrderState };

export interface OrderRepository {
  /**
   * One row per seller the account has a confirmed order with: how many seller orders, the first
   * and last payment, the gross and the refunds that succeeded. Read in one unit.
   */
  sellerTotalsOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<readonly AccountSellerTotals[]>;

  /**
   * The account's confirmed orders since an instant, newest first, at most `limit`, each with the
   * offers of its lines and the delivery quotes of its seller orders.
   */
  recentPurchasesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
    limit: number,
  ): Promise<readonly RecentPurchase[]>;

  /** The totals of one account's confirmed orders and succeeded refunds, read in one unit. */
  totalsOf(market: MarketContext, accountId: Id<'Account'>): Promise<AccountOrderTotals>;

  /**
   * The ids of accounts with at least one confirmed order, ascending, after `after`, at most
   * `limit` (a keyset walk for the customers reconcile).
   */
  accountsWithConfirmedOrders(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly Id<'Account'>[]>;

  /**
   * Inserts the order with its seller orders and lines. Answers `reference-taken`, having written
   * nothing, when another order of the Market already has the order's reference: the caller draws
   * a new one and tries again in the same unit.
   */
  insert(market: MarketContext, order: OrderState): Promise<'inserted' | 'reference-taken'>;

  findById(market: MarketContext, orderId: Id<'Order'>): Promise<OrderState | null>;

  /** The orders of the Market among `orderIds`, in one read (reporting's batches, at most 100). */
  findByIds(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderState[]>;

  /** The account's own order, or null: unknown and foreign are one answer. */
  findOwn(
    market: MarketContext,
    orderId: Id<'Order'>,
    accountId: Id<'Account'>,
  ): Promise<OrderState | null>;

  /**
   * Whether the account has a paid order in the Market (status confirmed): checkout's answer to
   * "is this the customer's first order" for promotions (package T2). Ordering's own history only.
   */
  hasPaidOrder(market: MarketContext, accountId: Id<'Account'>): Promise<boolean>;

  /**
   * The store credit of the account's orders placed at or after `since`, in minor units, cancelled
   * ones left out: how much it spent lately, for the buyer's confirmation (marketing 3.1e).
   */
  creditSpentSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<bigint>;

  /** The account's orders still waiting for payment (to supersede on a new checkout). */
  findPending(market: MarketContext, accountId: Id<'Account'>): Promise<readonly OrderState[]>;

  /**
   * The account's confirmed orders placed at or after `since`, newest first, at most 20 (older ones
   * are not read; the repeated order is the newest in practice): the orders that can hold a unit
   * still in the cart, or that paid it already (FE-20261128-checkout-idempotency-key).
   */
  findConfirmedSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly OrderState[]>;

  /**
   * The account's confirmed orders that may be the same purchase as `order`: confirmed after it was
   * placed and holding one of its sell units, at most one. However old either order is and however
   * many came between: a failed payment event can be run again days later (accounting 1.5).
   */
  findPaidTwin(market: MarketContext, order: OrderState): Promise<OrderState | null>;

  /**
   * Orders of the Market still waiting for payment with no money moved whose payment window
   * ended before `before`, oldest first: the safety sweep cancels them (package T2).
   */
  findExpiredUnpaid(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'Order'>[]>;

  /**
   * Claims the payment of `order` before anything of it is taken: at most one pending order that
   * holds a sell unit has the claim, and never one whose unit another order paid. Run in a unit of
   * its own: the account's lock makes two claims of one customer run one after the other. The claim
   * ends with the order (confirmed or cancelled); claiming again changes nothing.
   */
  claimPayment(
    market: MarketContext,
    order: OrderState,
    at: Temporal.Instant,
  ): Promise<PaymentClaim>;

  /** Whether a pending order of the account, other than `except`, claimed one of these sell units. */
  hasClaimedUnit(
    market: MarketContext,
    accountId: Id<'Account'>,
    units: readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[],
    except?: Id<'Order'>,
  ): Promise<boolean>;

  /**
   * Queues the pending orders with a PaymentIntent, placed before `placedBefore`, that have no time to
   * be looked at: ones an API node of an earlier version stored. Their first look is at `at`.
   */
  queueForgottenPayments(
    market: MarketContext,
    placedBefore: Temporal.Instant,
    at: Temporal.Instant,
  ): Promise<void>;

  /**
   * When the worker looks at the payment of an order, if nobody settled it before; its tries start
   * again at zero.
   */
  schedulePaymentFinish(
    market: MarketContext,
    orderId: Id<'Order'>,
    at: Temporal.Instant,
  ): Promise<void>;

  /** The pending orders whose money is held and whose time to finish came, oldest first. */
  findPaymentsToFinish(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly PaymentToFinish[]>;

  /**
   * The pending orders with a PaymentIntent of which no payment event reached us, and whose time to
   * look at it came, oldest first.
   */
  findPaymentsToConfirm(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly PaymentToConfirm[]>;

  /**
   * Takes one try of such an order (still `authorised`, or `none` seen) and sets the time of the next one. False when another run took it
   * or the order is no longer waiting. The order's version does not change.
   */
  claimPaymentFinish(
    market: MarketContext,
    waiting: PaymentToFinish,
    next: Temporal.Instant,
    paymentState: 'authorised' | 'none',
  ): Promise<boolean>;

  /**
   * What is still open for the account, for a decision that must not strand a customer (account
   * deletion): the orders waiting for payment, or paid and not yet delivered in every seller
   * order (cancelled orders and delivered ones are closed), and the refunds still pending.
   */
  countOpenOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<{ readonly openOrders: number; readonly pendingRefunds: number }>;

  /** The account's paid orders per tab of its Orders list (all, in progress, delivered, cancelled). */
  countOwnTabs(market: MarketContext, accountId: Id<'Account'>): Promise<OwnOrderTabCounts>;

  listOwn(
    market: MarketContext,
    accountId: Id<'Account'>,
    page: OrderPage,
  ): Promise<readonly OrderState[]>;

  /**
   * The Market's orders, newest first. `status` keeps one status; `reference` keeps the order
   * whose id, or one of whose seller orders' ids, is exactly that id, or whose reference it is.
   */
  listAll(
    market: MarketContext,
    filter: OrderFilter,
    page: OrderPage,
  ): Promise<readonly OrderState[]>;

  /** One offset page of the orders that match `filter`, in `sort` order. */
  pageAll(
    market: MarketContext,
    filter: OrderFilter,
    sort: OrderSort,
    offset: number,
    limit: number,
  ): Promise<readonly OrderState[]>;

  /** How many orders match `filter` (the total behind page numbers). */
  countMatching(market: MarketContext, filter: OrderFilter): Promise<number>;

  /** The Market's orders per status (one grouped count). */
  countAll(market: MarketContext): Promise<OrderStatusCounts>;

  /**
   * The Market's orders per Orders stage (groups and chips; each count is ORDERS, and an order is
   * counted in every stage it matches) and in all, over every order, paid or not. The stage rules
   * are the same `where` the list filters with.
   */
  countStages(market: MarketContext): Promise<OrderStageCounts>;

  /**
   * What the Orders list shows of each part that the order does not carry: whether it was refunded
   * in full and whether the platform's automatic cancels apply to it. Keyed by seller order id.
   */
  partFactsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, PartFacts>>;

  /**
   * Writes the mutable columns (status, reason, payment state, Stripe ids, times) under the
   * version the order was read at and raises it. `stale` writes nothing.
   */
  save(market: MarketContext, order: OrderState): Promise<'saved' | 'stale'>;

  /**
   * The buyer's first-order claims of a just-confirmed `order` (dashboards v2), in the unit that
   * saved it as confirmed: one claim per buyer and one per buyer and seller, each inserted with
   * `ON CONFLICT DO NOTHING` from the buyer's earliest paid order (this one included), then read
   * back. The order a claim names decides the flags (`buyerFirstOf`), written once on the
   * seller orders whose flags are still unknown. Two concurrent first payments of one buyer meet on
   * the claim's key, so only one is first. Returns the order with the flags as stored. An order not
   * confirmed is returned unchanged and claims nothing.
   */
  claimBuyerFirst(market: MarketContext, order: OrderState): Promise<OrderState>;

  /** The seller's paid seller orders (the order is `confirmed`), newest payment first. */
  listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    page: SellerOrderPage,
  ): Promise<readonly SellerOrderRecord[]>;

  /** One offset page of the seller's paid seller orders that match `filter`, in `sort` order. */
  pageForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    sort: SellerOrderSort,
    offset: number,
    limit: number,
  ): Promise<readonly SellerOrderRecord[]>;

  /** How many of the seller's paid seller orders match `filter` (the total behind page numbers). */
  countMatchingForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
  ): Promise<number>;

  /** The seller's paid seller orders per fulfilment step (one grouped count). */
  countForSeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerOrderCounts>;

  /** The seller's own paid seller order, or null: unknown, foreign and unpaid are one answer. */
  findForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<SellerOrderRecord | null>;

  /**
   * The customer account behind each of the seller's own paid seller orders among `sellerOrderIds`
   * (the order notices' short customer name). Unknown, foreign and unpaid ids are absent.
   */
  customerAccountsForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, Id<'Account'>>>;

  /**
   * The account's own seller orders of confirmed orders whose fulfilment is `delivered`, delivered
   * at or after `deliveredSince`, newest delivery first, at most `limit`; with `sellerOrderId`
   * only that one. Refunds are not looked at (a refunded order may still be reviewed).
   */
  deliveredSellerOrdersOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    query: {
      readonly deliveredSince: Temporal.Instant;
      readonly sellerOrderId: Id<'SellerOrder'> | null;
      readonly limit: number;
    },
  ): Promise<readonly DeliveredSellerOrderRecord[]>;

  /**
   * The Market's delivered seller orders of confirmed orders with `from <= deliveredAt < to`,
   * ordered by delivery then id, after `after`, at most `limit`, each with what the buyer paid for
   * its goods and its succeeded refunds of goods.
   */
  deliveredPaidGoods(
    market: MarketContext,
    query: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: DeliveredPaidGoodsCursor | null;
      readonly limit: number;
    },
  ): Promise<readonly DeliveredPaidGoods[]>;

  /**
   * The paid seller orders of one seller that are still to ship: not cancelled, not refunded in
   * full. Oldest payment first, at most `limit`. References and times only.
   */
  openOrdersOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly OpenSellerOrder[]>;

  /**
   * The seller health feed: when the seller's orders were paid in `[from, to)` and which were
   * marked ready in it, in one read. Orders cancelled before payment are never read; counters and
   * instants only. Fails past `limit` rows rather than answer with a cut-off count.
   */
  sellerHealthRows(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ): Promise<SellerHealthRows>;

  /** How many paid orders with goods of this seller were placed in the half-open spans. */
  countPlacedIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number>;

  /** When the first paid seller order that was not cancelled was paid; a seller without one is absent. */
  firstPaidAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>>;

  /** How many paid orders of the Market were placed in the half-open spans. */
  countOrdersPlacedIn(
    market: MarketContext,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number>;

  /**
   * Writes the fulfilment fields of one seller order only if it still stands at `from`; `stale`
   * writes nothing (a double click or a second tab).
   */
  saveFulfilment(
    market: MarketContext,
    sellerOrder: SellerOrder,
    from: Fulfilment,
  ): Promise<'saved' | 'stale'>;

  /**
   * Writes the ready time of one seller order only if it is still `to-ship`, accepted, not ready
   * yet and not cancelled; `stale` writes nothing (a double click, a second tab, an order that has moved on, or
   * one an admin cancelled).
   */
  saveReady(market: MarketContext, sellerOrder: SellerOrder): Promise<'saved' | 'stale'>;

  /**
   * Writes the acceptance time of one paid seller order only if it is still `to-ship`, not
   * accepted yet and not cancelled; `stale` writes nothing (a repeat, a second tab, an order that
   * was cancelled meanwhile). Holds the row lock until the unit ends.
   */
  saveAccepted(market: MarketContext, sellerOrder: SellerOrder): Promise<'saved' | 'stale'>;

  /**
   * Writes the platform-attention state of one seller order only if it is still `to-ship` with no
   * attention recorded; `stale` writes nothing.
   */
  saveAttention(market: MarketContext, sellerOrder: SellerOrder): Promise<'saved' | 'stale'>;

  /**
   * Clears the attention of one seller order only if it is still `expected`; `stale` writes
   * nothing. Holds the row lock until the unit ends.
   */
  clearAttention(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    expected: DeliveryAttention,
  ): Promise<'saved' | 'stale'>;

  /**
   * Replaces the attention of one seller order that still needs a courier (`to-ship` or `shipped`,
   * not cancelled), only if it is still `expected`; `stale` writes nothing. Holds the row lock.
   */
  replaceAttention(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    expected: DeliveryAttention,
    next: DeliveryAttention,
  ): Promise<'saved' | 'stale'>;

  /**
   * Writes a carrier problem (`carrier-exception` or `carrier-cancelled`) on one seller order
   * that is still `to-ship` or `shipped`, not cancelled, not refunded in full, with no attention
   * or only a carrier problem recorded; `stale` writes nothing. Holds the row lock until the unit ends.
   */
  saveCarrierProblem(market: MarketContext, sellerOrder: SellerOrder): Promise<'saved' | 'stale'>;

  /**
   * Records, once, that shipping booked a fleet over the Market's cap for this seller order
   * (`fallback_over_cap_at`). `stale` when it is already recorded or the seller order does not
   * exist; a repeated or concurrent delivery of the event writes nothing.
   */
  saveFallbackOverCap(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<'saved' | 'stale'>;

  /**
   * Records, once, that shipping booked a courier for this seller order (`courier_booked_at`).
   * `stale` when it is already recorded or the seller order does not exist.
   */
  saveCourierBooked(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<'saved' | 'stale'>;

  /** Shipped or delivered seller orders whose lines inventory has not recorded yet. */
  findUnrecordedShipments(
    market: MarketContext,
    limit: number,
  ): Promise<readonly SellerOrderRecord[]>;

  /**
   * Paid seller orders not yet in the seller ledger: fewest failed attempts first, then oldest
   * payment, so a seller order the ledger keeps refusing never blocks the ones behind it.
   */
  findUnrecordedLedger(market: MarketContext, limit: number): Promise<readonly SellerOrderRecord[]>;

  /**
   * Counts one more refused attempt to write the seller order into the ledger and answers the
   * count now (0 when the seller order is no longer pending).
   */
  countLedgerFailure(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<number>;

  /** Marks the seller order as written into the ledger; false when it was marked before. */
  markLedgerRecorded(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<boolean>;

  /**
   * An admin's cancellation (BUG-017): stamps every seller order of the order that is still
   * `to-ship`, not ready and not cancelled with the cancellation time, and answers how many it
   * stamped. In the cancellation's unit, under the row locks its refunds hold: a caller that
   * stamped fewer than the order's seller orders rolls the unit back.
   */
  markCancelled(market: MarketContext, orderId: Id<'Order'>, at: Temporal.Instant): Promise<number>;

  /**
   * One seller order cancelled on its own (seller accept flow): its seller rejecting it, the
   * buyer cancelling it, or the platform at the acceptance deadline. Guarded: only a paid seller
   * order still `to-ship`, not ready and not cancelled; for a rejection or an expiry one never
   * accepted, and for `not-ready` one accepted; for `uncollected` (part B2) instead an accepted
   * pickup that IS ready; anything else is `stale`. The write takes
   * the row lock, so it and a ready mark or an acceptance never both commit.
   */
  markSellerOrderCancelled(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    cancellation: SellerOrderCancellation,
  ): Promise<'saved' | 'stale'>;

  /**
   * Paid seller orders whose seller has not answered by their acceptance deadline (seller accept
   * flow, phase 2): `accept_by` at or before `now`, not accepted, still `to-ship`, not ready and
   * not cancelled, and marked for the automatic cancels (`auto_cancel_applies`). Oldest deadline
   * first, at most `limit`. Read without a lock: the cancelling
   * unit's guarded stamp decides each one again.
   */
  findAcceptanceExpired(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<
    readonly {
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly sellerId: Id<'Seller'>;
      readonly acceptBy: Temporal.Instant;
    }[]
  >;

  /**
   * Moves one deadline of an open seller order to `until`, only ever later: `accept` while it waits
   * for its seller's answer, `ready` while it is accepted and not ready. `stale` when it moved on or
   * its deadline is that late already. Only for an order its seller could not answer (a fault).
   */
  postponeDeadline(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    deadline: 'accept' | 'ready',
    until: Temporal.Instant,
  ): Promise<'saved' | 'stale'>;

  /**
   * Accepted pickups not ready yet whose stored ready deadline is at or before `until`, soonest
   * first, at most `limit`. One without a stored deadline is not in it. Read without a lock.
   */
  findPickupsReadyDueBy(
    market: MarketContext,
    until: Temporal.Instant,
    limit: number,
  ): Promise<
    readonly { readonly sellerOrderId: Id<'SellerOrder'>; readonly sellerId: Id<'Seller'> }[]
  >;

  /**
   * Paid seller orders still waiting for their seller's answer whose deadline is within the next
   * `leadMinutes` and not passed yet (seller accept flow, acceptance reminder): `accept_by` after
   * `now` and at or before `now + leadMinutes`, not accepted, not cancelled, still `to-ship`, not
   * ready and not reminded. Earliest deadline first, at most `limit`. Read without a lock: the
   * reminding unit's guarded stamp decides each one again.
   */
  findAcceptanceDueSoon(
    market: MarketContext,
    now: Temporal.Instant,
    leadMinutes: number,
    limit: number,
  ): Promise<
    readonly {
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly sellerId: Id<'Seller'>;
    }[]
  >;

  /**
   * Stamps a seller order as reminded at `now` (once): only while it is still to-ship, paid,
   * waiting for its seller's answer (not accepted, not cancelled, not ready), not reminded, and its
   * deadline is still ahead. `stale` when any of that no longer holds (the order was answered,
   * expired, reminded by another run, or the deadline passed).
   */
  markAcceptReminded(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    now: Temporal.Instant,
  ): Promise<'saved' | 'stale'>;

  /**
   * Accepted seller orders that may be past their ready deadline (seller accept flow, phase 2;
   * owner decision Q4): accepted, by their seller or at payment while the acceptance step is off
   * (one process), paid and refundable (confirmed, captured, with its PaymentIntent), still
   * `to-ship`, not ready and not cancelled, and their ready-by promise (the window start of a
   * scheduled one, else the acceptance plus the frozen prep minutes) plus `graceHours` at or before
   * `now`, or their stored ready deadline (ADR-0064) at or before `now`; and only where the automatic cancels apply (`auto_cancel_applies`: paid by a release that
   * has them, never a seller order paid before; owner decision of 30 Nov 2026). Oldest acceptance
   * first, at most `limit`; a non-scheduled order is looked for among the
   * oldest few batches, so one behind many long-prep orders not due yet waits a run or two (they
   * fall due within their at most 2880 prep minutes). Read without a lock: the cancelling unit's
   * guarded stamp and the domain's `readyDeadlineOf` decide each one again.
   */
  findReadyOverdue(
    market: MarketContext,
    now: Temporal.Instant,
    graceHours: number,
    limit: number,
  ): Promise<
    readonly {
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly sellerId: Id<'Seller'>;
      readonly pickup: boolean;
    }[]
  >;

  /**
   * Ready pickup seller orders whose buyer has not collected them (seller accept flow, phase 2, part
   * B2): pickup, accepted, ready at or before `now - graceHours` (or with a stored collect deadline,
   * ADR-0064, at or before `now`), still `to-ship` and not cancelled,
   * paid and refundable (confirmed, captured, with its PaymentIntent), with no refund still waiting
   * for Stripe (it would be refused, and starve the batch), and only where the automatic cancels
   * apply (`auto_cancel_applies`: never a seller order paid before them). Oldest ready mark first, at
   * most `limit`. Read without a lock: the cancelling unit's guarded stamp and the domain's
   * `collectDeadlineOf` decide each one again.
   */
  findPickupUncollected(
    market: MarketContext,
    now: Temporal.Instant,
    graceHours: number,
    limit: number,
  ): Promise<
    readonly { readonly orderId: Id<'Order'>; readonly sellerOrderId: Id<'SellerOrder'> }[]
  >;

  /** Cancelled seller orders whose stock inventory has not released yet, oldest cancel first. */
  findStockToRelease(market: MarketContext, limit: number): Promise<readonly SellerOrderRecord[]>;

  /** Marks a cancelled seller order's stock as released (once; a second call changes nothing). */
  markStockReleased(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Marks the lines as recorded in inventory (once; a second call changes nothing). */
  markInventoryRecorded(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<void>;
}

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

/** How one seller order is cancelled on its own, and when. */
export type SellerOrderCancellation =
  | {
      readonly kind: 'seller-rejected';
      readonly rejectReason: RejectReason;
      readonly at: Temporal.Instant;
    }
  | {
      readonly kind: 'customer' | 'expired' | 'not-ready' | 'uncollected';
      readonly at: Temporal.Instant;
    };
