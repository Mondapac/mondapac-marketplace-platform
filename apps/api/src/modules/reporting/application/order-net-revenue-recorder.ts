import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { marketDayOf } from '../domain/facts';
import {
  cashbackOf,
  checkPlatformCredit,
  feesOf,
  lostDisputesOf,
  orderGoodsOf,
  orderNetRevenueOf,
  type PlatformCredit,
} from '../domain/order-net-revenue';
import type { MarketZone } from './ports/market-zone';
import type { OrderNetRevenueRead } from './ports/order-net-revenue-sources';
import type {
  OrderNetRevenueStore,
  OrderReads,
  PaidOrder,
  PlatformCreditStore,
  ReadOf,
} from './ports/order-net-revenue-store';

export interface OrderNetRevenueRecorderDependencies {
  readonly store: OrderNetRevenueStore;
  readonly zone: MarketZone;
}

/** What one write did to its orders' figures. */
export interface OrdersRecorded {
  readonly orders: number;
  /** Orders that counted and now have another figure, or no longer count. */
  readonly corrected: readonly Id<'Order'>[];
  /** Orders that did not count and now do. */
  readonly settled: number;
  /** Orders that do not count after the write. */
  readonly open: number;
}

/** The later of two reads of one owner: a slow worker never puts old figures back. */
const newer = <T>(stored: ReadOf<T> | null, read: ReadOf<T> | null): ReadOf<T> | null => {
  if (read === null) return stored;
  if (stored === null) return read;
  return read.readAt.epochMilliseconds >= stored.readAt.epochMilliseconds ? read : stored;
};

const NO_READS: OrderReads = { goods: null, cashback: null, fees: null, lostDisputes: null };

/**
 * The one write path of `reporting.order_net_revenue` (net revenue, PR 2.1), inside the caller's
 * unit. Three writers use it: what other modules reported ({@link record}), a delivery cost
 * ({@link refreshOrders}) and a ledger row ({@link refreshSellerOrders}).
 *
 * The order of the steps prevents a lost update, also under READ COMMITTED: the caller's source
 * rows are written first (in seller order id order), then the order's row is inserted if missing
 * and locked (in order id order), and only then are reporting's own sources read and added up. Two
 * writers of one order wait for each other on that row, and the second one sees the first one's
 * rows. A SERIALIZABLE caller gets a conflict instead, which the unit of work retries.
 */
export class OrderNetRevenueRecorder {
  constructor(private readonly deps: OrderNetRevenueRecorderDependencies) {}

  /**
   * Records what the owners reported of the orders. Refuses, before writing, an order in another
   * currency than the Market's and figures that cannot be right (`RangeError`).
   */
  async record(
    market: MarketContext,
    reads: readonly OrderNetRevenueRead[],
  ): Promise<OrdersRecorded> {
    const zone = this.deps.zone.zoneOf(market);
    const expected = this.deps.zone.currencyOf(market);
    const byOrder = new Map<string, OrderReads>();
    const orders = reads.map((read): PaidOrder => {
      const { orderId, currency, paidAt } = read.goods.value;
      if (currency !== expected) {
        throw new RangeError(`reporting: an order in ${currency} for a Market in ${expected}`);
      }
      const { disputes, fees } = read;
      byOrder.set(orderId, {
        goods: { value: orderGoodsOf(read.goods.value), readAt: read.goods.readAt },
        cashback: {
          value: cashbackOf(read.cashback.value, currency),
          readAt: read.cashback.readAt,
        },
        fees: {
          value: { ...feesOf(fees.value, currency), complete: fees.value.state === 'read' },
          readAt: fees.readAt,
        },
        lostDisputes: {
          value: lostDisputesOf(
            disputes.value.disputes,
            disputes.value.ledger,
            fees.value.state,
            currency,
          ),
          readAt: disputes.readAt,
        },
      });
      return { orderId, currency, paidAt, paidDay: marketDayOf(paidAt, zone) };
    });
    // Before the orders' rows are locked, like every source row. In the currency Stripe took each fee
    // in, with the day it was charged: for the tax of the costs, not for the order's figure.
    await this.deps.store.putFeeCharges(
      market,
      reads.flatMap(({ goods, fees }) =>
        fees.value.charges.map((charge) => ({
          ...charge,
          orderId: goods.value.orderId,
          chargedDay: marketDayOf(charge.chargedAt, zone),
        })),
      ),
    );
    return this.rebuild(market, orders, byOrder);
  }

  /** Adds the orders up again after a delivery cost of theirs was written in this unit. */
  async refreshOrders(
    market: MarketContext,
    orders: readonly Omit<PaidOrder, 'paidDay'>[],
  ): Promise<void> {
    const zone = this.deps.zone.zoneOf(market);
    await this.rebuild(
      market,
      orders.map((order) => ({ ...order, paidDay: marketDayOf(order.paidAt, zone) })),
    );
  }

  /**
   * Adds the orders of the seller orders up again after a ledger row of theirs was written in this
   * unit. A seller order the sales facts do not know yet is passed over: its order's row waits, as
   * its commission does not agree with the ledger, until the order is read again.
   */
  async refreshSellerOrders(
    market: MarketContext,
    sellerOrderIds: readonly string[],
  ): Promise<void> {
    if (sellerOrderIds.length === 0) return;
    await this.rebuild(market, await this.deps.store.ordersOf(market, sellerOrderIds));
  }

  private async rebuild(
    market: MarketContext,
    orders: readonly PaidOrder[],
    reads: ReadonlyMap<string, OrderReads> = new Map(),
  ): Promise<OrdersRecorded> {
    if (orders.length === 0) return { orders: 0, corrected: [], settled: 0, open: 0 };
    const { store } = this.deps;
    const locked = await store.lock(market, orders);
    const current = locked.map(({ order, reads: stored, figure: before }) => {
      const read = reads.get(order.orderId) ?? NO_READS;
      return {
        order,
        before,
        reads: {
          goods: newer(stored.goods, read.goods),
          cashback: newer(stored.cashback, read.cashback),
          fees: newer(stored.fees, read.fees),
          lostDisputes: newer(stored.lostDisputes, read.lostDisputes),
        },
      };
    });
    const sellerOrderIds = current.flatMap((row) => row.reads.goods?.value.sellerOrderIds ?? []);
    const deliveries = await store.deliveries(
      market,
      current.map((row) => row.order.orderId),
    );
    const commissions = await store.commissions(market, sellerOrderIds);
    const corrected: Id<'Order'>[] = [];
    let settled = 0;
    let open = 0;
    for (const { order, before, reads: held } of current) {
      const recordedCommission = (held.goods?.value.sellerOrderIds ?? []).reduce(
        (total, id) => total + (commissions.get(id) ?? 0n),
        0n,
      );
      const figure = orderNetRevenueOf({
        goods: held.goods?.value ?? null,
        cashback: held.cashback?.value ?? null,
        fees: held.fees?.value ?? null,
        lostDisputes: held.lostDisputes?.value ?? null,
        deliveries: deliveries.get(order.orderId) ?? [],
        recordedCommission,
      });
      await store.save(market, order.orderId, held, figure);
      if (figure.status !== 'counted') open += 1;
      else if (before.status !== 'counted') settled += 1;
      if (before.status === 'counted' && figure.net !== before.net) corrected.push(order.orderId);
    }
    return { orders: current.length, corrected, settled, open };
  }
}

/** The one write path of `reporting.platform_credits`, inside the caller's unit. */
export class PlatformCreditRecorder {
  constructor(
    private readonly deps: { readonly store: PlatformCreditStore; readonly zone: MarketZone },
  ) {}

  /** Refuses, before writing, a credit in another currency than the Market's or a malformed one. */
  async record(market: MarketContext, credits: readonly ReadOf<PlatformCredit>[]): Promise<number> {
    if (credits.length === 0) return 0;
    const zone = this.deps.zone.zoneOf(market);
    const expected = this.deps.zone.currencyOf(market);
    for (const { value } of credits) {
      checkPlatformCredit(value);
      if (value.currency !== expected) {
        throw new RangeError(
          `reporting: a credit in ${value.currency} for a Market in ${expected}`,
        );
      }
    }
    await this.deps.store.put(
      market,
      credits.map((credit) => ({ ...credit, givenDay: marketDayOf(credit.value.givenAt, zone) })),
    );
    return credits.length;
  }
}
