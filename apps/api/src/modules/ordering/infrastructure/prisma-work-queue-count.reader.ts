import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WorkQueueCount } from '../../../platform/work-queue/work-queue-count';
import {
  FAILED_PAYMENT_REASONS,
  FAILED_PAYMENT_WINDOW_HOURS,
  type WorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { attentionWhere } from '../domain/delivery-method';
import {
  IN_PROGRESS_STAGES,
  type InProgressStage,
  type OrdersInProgress,
} from '../domain/fulfilment-stage';
import { costOverCapWhere, inProgressPartWhere } from './fulfilment-stage-where';

export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
export const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const earliest = (instants: readonly (Temporal.Instant | null)[]): Temporal.Instant | null =>
  instants.reduce<Temporal.Instant | null>(
    (first, at) =>
      at === null ? first : first === null || Temporal.Instant.compare(at, first) < 0 ? at : first,
    null,
  );

/**
 * The paid orders still waiting for their seller's answer (seller accept flow: confirmed,
 * `to-ship`, not cancelled, not accepted, not refunded in full), for the Market or one seller.
 */
export const awaitingWhere = (market: MarketContext, scope: { readonly sellerId?: Id<'Seller'> }) =>
  ({
    marketId: market.marketId,
    tenantId: market.tenantId,
    ...scope,
    paidAt: { not: null },
    fulfilment: 'to-ship',
    cancelledAt: null,
    acceptedAt: null,
    refundedInFull: false,
    order: { status: 'confirmed' },
  }) as const;

/**
 * {@link WorkQueueCountReader} over Prisma (the late rule is documented on the port). The
 * not-ready orders read the to-ship partial index (`fulfilment = 'to-ship'`, small by nature);
 * their ready-by time is `accepted_at` plus the frozen minutes (seller accept flow: `paid_at`
 * while the Market's acceptance step is off), so they are counted once per distinct number of
 * minutes; an order still waiting for its seller has no ready-by time yet and is not counted.
 * Kept in Prisma rather than one raw statement (ADR-0030's reviewed list): the distinct values
 * among open orders are a handful per Market (one per delivery method's setting, plus the values
 * a setting held before it changed), and a read-only unit opens no transaction (ADR-0025), so
 * those counts run side by side. `accepted_at` filters the same small to-ship set; an index on it
 * waits for the to-ship volume to need one (FE-20261130-accepted-at-index). The scheduled orders not delivered read the
 * partial index on (market_id, delivery_window_end) of the open scheduled orders.
 *
 * The seller tasks (dashboards upgrade, phase 1, PR 6) add the seller id to the same statements
 * and read the partial index (market_id, seller_id) of the seller's open paid orders
 * (`seller_orders_market_id_seller_id_open_idx`: not delivered, not refunded in full), which every
 * one of them implies.
 */
export class PrismaWorkQueueCountReader implements WorkQueueCountReader {
  constructor(private readonly prisma: PrismaService) {}

  lateDeliveries(
    market: MarketContext,
    now: Temporal.Instant,
    overdueBefore: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount> {
    return this.late(market, {}, now, overdueBefore, signal);
  }

  sellerLateOrders(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    overdueBefore: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount> {
    return this.late(market, { sellerId }, now, overdueBefore, signal);
  }

  async sellerToShipToday(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    dayStart: Temporal.Instant,
    dayEnd: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const open = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      sellerId,
      paidAt: { not: null },
      fulfilment: 'to-ship',
      readyAt: null,
      refundedInFull: false,
    } as const;
    // The ready-by time counts from the acceptance: an order still waiting for its seller has none
    // yet (the acceptance deadline is its task, seller accept flow phase 2).
    const notScheduled = {
      ...open,
      acceptedAt: { not: null },
      deliveryMethod: { not: 'scheduled' },
      readyPrepMinutes: { not: null },
    } as const;
    const [minutes, scheduled] = await Promise.all([
      orders.groupBy({ by: ['readyPrepMinutes'], where: notScheduled }),
      orders.aggregate({
        where: {
          ...open,
          deliveryMethod: 'scheduled',
          deliveryWindowStart: { gte: toDate(dayStart), lt: toDate(dayEnd) },
          deliveryWindowEnd: { gte: toDate(now) },
        },
        _count: { _all: true },
        _min: { paidAt: true },
      }),
    ]);
    if (signal.aborted) throw new Error('The dashboard stopped waiting');
    const perMinutes = await Promise.all(
      minutes.map(async ({ readyPrepMinutes }) => {
        const prep = readyPrepMinutes ?? 0;
        // The ready-by time (accepted at plus the minutes) is from now to the end of the local day.
        const due = await orders.aggregate({
          where: {
            ...notScheduled,
            readyPrepMinutes: prep,
            acceptedAt: {
              gte: toDate(now.subtract({ minutes: prep })),
              lt: toDate(dayEnd.subtract({ minutes: prep })),
            },
          },
          _count: { _all: true },
          _min: { paidAt: true },
        });
        return { count: due._count._all, paidAt: due._min.paidAt };
      }),
    );
    const parts = [
      ...perMinutes,
      { count: scheduled._count._all, paidAt: scheduled._min.paidAt },
    ].filter((part) => part.count > 0);
    return {
      count: parts.reduce((n, part) => n + part.count, 0),
      overdue: 0,
      oldestAt: earliest(
        parts.map((part) => (part.paidAt === null ? null : toInstant(part.paidAt))),
      ),
    };
  }

  sellerPickupsUncollected(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    return this.uncollected(market, { sellerId }, staleBefore);
  }

  pickupsUncollected(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    return this.uncollected(market, {}, staleBefore);
  }

  async sellerAwaitingAcceptance(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const waiting = awaitingWhere(market, { sellerId });
    const [all, overdue] = await Promise.all([
      orders.aggregate({ where: waiting, _count: { _all: true }, _min: { paidAt: true } }),
      orders.count({ where: { ...waiting, acceptBy: { lte: toDate(now) } } }),
    ]);
    const oldest = all._min.paidAt;
    return {
      count: all._count._all,
      overdue,
      oldestAt: oldest === null || all._count._all === 0 ? null : toInstant(oldest),
    };
  }

  /** The admin row is a deadline row: its `oldestAt` is the nearest acceptance deadline. */
  async awaitingAcceptance(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const waiting = awaitingWhere(market, {});
    const [all, overdue] = await Promise.all([
      orders.aggregate({ where: waiting, _count: { _all: true }, _min: { acceptBy: true } }),
      orders.count({ where: { ...waiting, acceptBy: { lte: toDate(now) } } }),
    ]);
    const nearest = all._min.acceptBy;
    return {
      count: all._count._all,
      overdue,
      oldestAt: nearest === null || all._count._all === 0 ? null : toInstant(nearest),
    };
  }

  /** Every paid seller order with a delivery problem; each one is overdue (an incident). */
  async deliveryProblems(market: MarketContext): Promise<WorkQueueCount> {
    const count = await this.prisma.tx(market).orderingSellerOrder.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        paidAt: { not: null },
        ...attentionWhere('any'),
      },
    });
    return { count, overdue: count, oldestAt: null };
  }

  /** The Cost over cap tab of the Delivery costs list. */
  async costOverCap(market: MarketContext): Promise<WorkQueueCount> {
    const count = await this.prisma.tx(market).orderingSellerOrder.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        paidAt: { not: null },
        ...costOverCapWhere,
      },
    });
    return { count, overdue: 0, oldestAt: null };
  }

  /**
   * The orders on each in-progress chip, read from their parts: one row per order, never a count over
   * `orders`, whose plan scans the whole table once the parts are misestimated. The partial indexes
   * `seller_orders_market_id_open_to_ship_idx` and `seller_orders_market_id_shipped_idx` hold only
   * the parts that are open or on their way (`pickup-waiting` has the pickup deadline job's). One stage after another, so the card takes one
   * connection, and nothing is read once the caller gave up.
   */
  async ordersInProgress(market: MarketContext, signal: AbortSignal): Promise<OrdersInProgress> {
    const parts = this.prisma.tx(market).orderingSellerOrder;
    const counts = new Map<InProgressStage, number>();
    for (const stage of IN_PROGRESS_STAGES) {
      if (signal.aborted) throw new Error('The dashboard stopped waiting');
      const orders = await parts.groupBy({
        by: ['orderId'],
        where: { marketId: market.marketId, ...inProgressPartWhere(stage) },
      });
      counts.set(stage, orders.length);
    }
    return Object.fromEntries(counts) as OrdersInProgress;
  }

  /** The ready pickups not collected, for the Market or (with `scope`) one seller's. */
  private async uncollected(
    market: MarketContext,
    scope: { readonly sellerId?: Id<'Seller'> },
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const ready = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      ...scope,
      paidAt: { not: null },
      deliveryMethod: 'pickup',
      fulfilment: 'to-ship',
      readyAt: { not: null },
      // A ready pickup the platform cancelled (not collected in time) waits for nobody.
      cancelledAt: null,
      refundedInFull: false,
    } as const;
    const [all, overdue] = await Promise.all([
      orders.aggregate({ where: ready, _count: { _all: true }, _min: { readyAt: true } }),
      orders.count({ where: { ...ready, readyAt: { lt: toDate(staleBefore) } } }),
    ]);
    const oldest = all._min.readyAt;
    return {
      count: all._count._all,
      overdue,
      oldestAt: oldest === null || all._count._all === 0 ? null : toInstant(oldest),
    };
  }

  /** The late rule of the port, for the Market or (with `scope`) for one seller's orders. */
  private async late(
    market: MarketContext,
    scope: { readonly sellerId?: Id<'Seller'> },
    now: Temporal.Instant,
    overdueBefore: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const notReady = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      ...scope,
      paidAt: { not: null },
      acceptedAt: { not: null },
      fulfilment: 'to-ship',
      readyAt: null,
      refundedInFull: false,
      deliveryMethod: { not: 'scheduled' },
      readyPrepMinutes: { not: null },
    } as const;
    const scheduled = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      ...scope,
      paidAt: { not: null },
      fulfilment: { not: 'delivered' },
      refundedInFull: false,
      deliveryMethod: 'scheduled',
      deliveryWindowEnd: { not: null },
    } as const;
    const [minutes, windowLate, windowOverdue] = await Promise.all([
      orders.groupBy({ by: ['readyPrepMinutes'], where: notReady }),
      orders.aggregate({
        where: { ...scheduled, deliveryWindowEnd: { lt: toDate(now) } },
        _count: { _all: true },
        _min: { deliveryWindowEnd: true },
      }),
      orders.count({ where: { ...scheduled, deliveryWindowEnd: { lt: toDate(overdueBefore) } } }),
    ]);
    if (signal.aborted) throw new Error('The dashboard stopped waiting');
    const perMinutes = await Promise.all(
      minutes.map(async ({ readyPrepMinutes }) => {
        const prep = readyPrepMinutes ?? 0;
        const where = (before: Temporal.Instant) => ({
          ...notReady,
          readyPrepMinutes: prep,
          acceptedAt: { lt: toDate(before.subtract({ minutes: prep })) },
        });
        const [late, overdue] = await Promise.all([
          orders.aggregate({
            where: where(now),
            _count: { _all: true },
            _min: { acceptedAt: true },
          }),
          orders.count({ where: where(overdueBefore) }),
        ]);
        const accepted = late._min.acceptedAt;
        return {
          count: late._count._all,
          overdue,
          oldestAt: accepted === null ? null : toInstant(accepted).add({ minutes: prep }),
        };
      }),
    );
    const windowEnd = windowLate._min.deliveryWindowEnd;
    const parts = [
      ...perMinutes,
      {
        count: windowLate._count._all,
        overdue: windowOverdue,
        oldestAt: windowEnd === null ? null : toInstant(windowEnd),
      },
    ].filter((part) => part.count > 0);
    return {
      count: parts.reduce((n, part) => n + part.count, 0),
      overdue: parts.reduce((n, part) => n + part.overdue, 0),
      oldestAt: earliest(parts.map((part) => part.oldestAt)),
    };
  }

  async pendingRefunds(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const refunds = this.prisma.tx(market).orderingRefund;
    const pending = { marketId: market.marketId, tenantId: market.tenantId, state: 'pending' };
    const [all, overdue] = await Promise.all([
      refunds.aggregate({ where: pending, _count: { _all: true }, _min: { requestedAt: true } }),
      refunds.count({ where: { ...pending, requestedAt: { lt: toDate(staleBefore) } } }),
    ]);
    const oldest = all._min.requestedAt;
    return {
      count: all._count._all,
      overdue,
      oldestAt: oldest === null || all._count._all === 0 ? null : toInstant(oldest),
    };
  }

  async failedPayments(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const orders = this.prisma.tx(market).orderingOrder;
    const since = now.subtract({ hours: FAILED_PAYMENT_WINDOW_HOURS });
    const failed = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      status: 'cancelled',
      cancelReason: { in: [...FAILED_PAYMENT_REASONS] },
      cancelledAt: { gte: toDate(since) },
    };
    const [all, overdue] = await Promise.all([
      orders.aggregate({ where: failed, _count: { _all: true }, _min: { cancelledAt: true } }),
      orders.count({
        where: { ...failed, cancelledAt: { gte: toDate(since), lt: toDate(staleBefore) } },
      }),
    ]);
    const oldest = all._min.cancelledAt;
    return {
      count: all._count._all,
      overdue,
      oldestAt: oldest === null || all._count._all === 0 ? null : toInstant(oldest),
    };
  }
}
