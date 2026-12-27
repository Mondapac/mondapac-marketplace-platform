import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MarketDay } from '../../domain/facts';
import type {
  FeeCharge,
  OrderDelivery,
  OrderGoods,
  OrderNetRevenue,
  Part,
  PlatformCredit,
} from '../../domain/order-net-revenue';

/** What never changes of a paid order. */
export interface PaidOrder {
  readonly orderId: Id<'Order'>;
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  /** The day everything of the order belongs to, in the Market's zone. */
  readonly paidDay: MarketDay;
}

/** What one owner said, and when that read began. */
export interface ReadOf<T> {
  readonly value: T;
  readonly readAt: Temporal.Instant;
}

/** The newest read of each outside owner; null while there is none. */
export interface OrderReads {
  readonly goods: ReadOf<OrderGoods> | null;
  readonly cashback: ReadOf<Part> | null;
  /**
   * `complete`: payments said it knows every fee of the order, whatever currency they are in. Null on
   * a read stored before this was kept.
   */
  readonly fees: ReadOf<Part & { readonly complete: boolean | null }> | null;
  readonly lostDisputes: ReadOf<Part> | null;
}

/** A fee of an order, on the Market day it was charged. */
export interface FeeChargeFact extends FeeCharge {
  readonly orderId: Id<'Order'>;
  readonly chargedDay: MarketDay;
}

export interface StoredOrder {
  readonly order: PaidOrder;
  readonly reads: OrderReads;
  /** The figure stored before this write: `net` is null unless the order counted. */
  readonly figure: Pick<OrderNetRevenue, 'status' | 'net'>;
}

/** An order that a later read can still settle. */
export interface UnsettledOrder {
  readonly orderId: Id<'Order'>;
  /**
   * Its seller orders when only reporting's own ledger facts keep its commission waiting; else
   * empty. Usually their event is on its way; when it was lost, only a new read brings the rows.
   */
  readonly ledgerBehind: readonly Id<'SellerOrder'>[];
}

/**
 * Mondapac's net revenue per order (table `reporting.order_net_revenue`). Every method runs inside
 * the caller's unit and is scoped to its Market. A writer calls {@link lock} after its own source
 * rows are written and before it reads any figure to add up: two writers of one order then run one
 * after the other, and the second one sees what the first one wrote.
 */
export interface OrderNetRevenueStore {
  /**
   * Copies Stripe's fees that are not stored yet (table `reporting.fee_charges`, insert-only). Throws
   * `ReportingFactConflict` when a stored fee says something else: a fee never changes.
   */
  putFeeCharges(market: MarketContext, fees: readonly FeeChargeFact[]): Promise<void>;
  /**
   * Inserts the orders that have no row yet (nothing read: they wait), then locks the row of each
   * until the unit ends, both in order id order, and answers them. Throws `ReportingFactConflict`
   * when a stored row names another currency or payment time.
   */
  lock(market: MarketContext, orders: readonly PaidOrder[]): Promise<readonly StoredOrder[]>;
  /** The delivery cost rows of the orders. */
  deliveries(
    market: MarketContext,
    orderIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly OrderDelivery[]>>;
  /** `commission` less `refund-commission` per seller order; one without a ledger row is absent. */
  commissions(
    market: MarketContext,
    sellerOrderIds: readonly string[],
  ): Promise<ReadonlyMap<string, bigint>>;
  /** The paid orders of the seller orders, as far as the sales facts know them. */
  ordersOf(market: MarketContext, sellerOrderIds: readonly string[]): Promise<readonly PaidOrder[]>;
  /**
   * The orders that wait, are disputed or have an unknown part, whatever their age, by order id
   * after `after`: what the nightly check reads again.
   */
  unsettled(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly UnsettledOrder[]>;
  /** The recorded orders paid on that day, by order id after `after`. */
  paidOn(
    market: MarketContext,
    day: MarketDay,
    after: string | null,
    limit: number,
  ): Promise<readonly Id<'Order'>[]>;
  /** Writes the figure of a locked order with the reads it was made of. */
  save(
    market: MarketContext,
    orderId: Id<'Order'>,
    reads: OrderReads,
    figure: OrderNetRevenue,
  ): Promise<void>;
}

export const ORDER_NET_REVENUE_STORE = Symbol('reporting.OrderNetRevenueStore');

/** Credit given outside an order (table `reporting.platform_credits`), one row per credit. */
export interface PlatformCreditStore {
  /**
   * Writes each credit over the stored one, unless that one was read later. Throws
   * `ReportingFactConflict` when a stored credit has another kind, currency or day.
   */
  put(
    market: MarketContext,
    credits: readonly (ReadOf<PlatformCredit> & { readonly givenDay: MarketDay })[],
  ): Promise<void>;
}

export const PLATFORM_CREDIT_STORE = Symbol('reporting.PlatformCreditStore');
