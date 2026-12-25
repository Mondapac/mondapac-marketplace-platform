import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  DisputeLedgerRow,
  OrderCashback,
  OrderDispute,
  OrderFees,
  OrderGoodsSource,
  PlatformCredit,
  PlatformCreditSource,
} from '../../domain/order-net-revenue';
import type { ReadOf } from './order-net-revenue-store';
import type { SourcePage, SourceUnavailable, SourceWindow } from './report-sources';

/** The most orders, or credits, one call reads (the smallest limit of the owners' facades). */
export const NET_REVENUE_BATCH = 100;

/** Ordering's change lists the nightly check reads, in the order they are read. */
export const ORDER_CHANGE_LISTS = ['orders', 'refunds'] as const;
export type OrderChangeList = (typeof ORDER_CHANGE_LISTS)[number];

/** One paid order as each owner reported it, with the time each read began. */
export interface OrderNetRevenueRead {
  readonly goods: ReadOf<OrderGoodsSource>;
  readonly cashback: ReadOf<readonly OrderCashback[]>;
  readonly fees: ReadOf<OrderFees>;
  readonly disputes: ReadOf<{
    readonly disputes: readonly OrderDispute[];
    readonly ledger: readonly DisputeLedgerRow[];
  }>;
}

/**
 * What net revenue is read from: ordering, commission-payouts, promotions, payments and the wallet
 * through their reporting facades, with the caller's system-actor context unchanged. Read outside
 * any unit; never a table of theirs, never a buyer.
 */
export interface OrderNetRevenueSources {
  /** The paid ones among at most {@link NET_REVENUE_BATCH} orders; any other is absent. */
  orders(
    context: CallContext,
    orderIds: readonly string[],
    now: () => Temporal.Instant,
  ): Promise<Result<readonly OrderNetRevenueRead[], SourceUnavailable>>;
  /**
   * The credits given outside an order among at most {@link NET_REVENUE_BATCH} ids of one owner.
   * A cashback, a credit that a seller funds, one never given and an unknown one are absent.
   */
  credits(
    context: CallContext,
    source: PlatformCreditSource,
    creditIds: readonly string[],
  ): Promise<Result<readonly PlatformCredit[], SourceUnavailable>>;
  /**
   * The orders that changed in the window: `orders` (paid, accepted, booked, shipped, delivered,
   * cancelled) or `refunds` (a refund succeeded). A page may name one order several times; `next` is
   * the cursor of the owner's list, not an order id.
   */
  ordersChanged(
    context: CallContext,
    list: OrderChangeList,
    window: SourceWindow,
    after: string | null,
  ): Promise<Result<SourcePage<string>, SourceUnavailable>>;
  /** The credits one owner gave in the window, as {@link credits} answers them. */
  creditsGiven(
    context: CallContext,
    source: PlatformCreditSource,
    window: SourceWindow,
    after: string | null,
  ): Promise<Result<SourcePage<PlatformCredit>, SourceUnavailable>>;
}

export const ORDER_NET_REVENUE_SOURCES = Symbol('reporting.OrderNetRevenueSources');
