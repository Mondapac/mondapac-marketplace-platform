import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  ADMIN_CREDITS_BACKFILL_KIND,
  NET_REVENUE_BACKFILL_KIND,
  POINTS_CREDITS_BACKFILL_KIND,
  REFERRAL_CREDITS_BACKFILL_KIND,
} from '../application/ports/backfill-progress-store';
import type { NetRevenueKpiReader } from '../application/ports/net-revenue-kpi-reader';
import type { HistoryState, NetRevenueHistory, OrderGroup } from '../domain/net-revenue-figure';
import { NET_REVENUE_STATUSES } from '../domain/order-net-revenue';
import type { DayRange } from '../domain/period';
import { dayToDate } from './prisma-fact-store';

/** Order ids of one statement: well under PostgreSQL's 65,535 bind parameters. */
const ID_BATCH = 5_000;

const between = (range: DayRange) => ({ gte: dayToDate(range.from), lte: dayToDate(range.to) });

/**
 * {@link NetRevenueKpiReader}: `reporting.order_net_revenue` by `(market_id, paid_day, status)`,
 * `platform_credits` by `(market_id, given_day)`, `daily_seller_sales` by its key and
 * `delivery_costs` by `(market_id, paid_day)` and `(market_id, order_id)`. All inside reporting's own
 * schema.
 */
export class PrismaNetRevenueKpiReader implements NetRevenueKpiReader {
  constructor(private readonly prisma: PrismaService) {}

  async rangeSums(market: MarketContext, currency: string, range: DayRange) {
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId, currency };
    const [rows, credits, sales] = await Promise.all([
      client.reportingOrderNetRevenue.groupBy({
        by: ['status', 'commissionState'],
        where: { ...scope, paidDay: between(range) },
        _count: { _all: true },
        _sum: {
          gmvAmount: true,
          commissionAmount: true,
          deliveryResultAmount: true,
          platformDiscountAmount: true,
          cashbackAmount: true,
          platformRefundAmount: true,
          feeAmount: true,
          lostDisputeAmount: true,
        },
        _max: { updatedAt: true },
      }),
      client.reportingPlatformCredit.aggregate({
        where: { ...scope, givenDay: between(range) },
        _sum: { amount: true, takenBackAmount: true },
      }),
      client.reportingDailySellerSales.aggregate({
        where: { ...scope, marketDay: between(range) },
        _sum: { goodsAmount: true, goodsTaxAmount: true },
      }),
    ]);
    const newest = rows.reduce<Date | null>((latest, { _max: { updatedAt } }) => {
      return updatedAt !== null && (latest === null || updatedAt > latest) ? updatedAt : latest;
    }, null);
    const groups = rows.map((row): OrderGroup => {
      const status = NET_REVENUE_STATUSES.find((known) => known === row.status);
      if (status === undefined) throw new Error('reporting: unknown net revenue status');
      return {
        status,
        commissionKnown: row.commissionState === 'known',
        orders: row._count._all,
        gmv: row._sum.gmvAmount ?? 0n,
        commission: row._sum.commissionAmount ?? 0n,
        deliveryResult: row._sum.deliveryResultAmount ?? 0n,
        platformDiscounts: row._sum.platformDiscountAmount ?? 0n,
        cashback: row._sum.cashbackAmount ?? 0n,
        platformRefunds: row._sum.platformRefundAmount ?? 0n,
        fees: row._sum.feeAmount ?? 0n,
        lostDisputes: row._sum.lostDisputeAmount ?? 0n,
      };
    });
    return {
      sums: {
        groups,
        salesGmv: (sales._sum.goodsAmount ?? 0n) - (sales._sum.goodsTaxAmount ?? 0n),
        credits: (credits._sum.amount ?? 0n) - (credits._sum.takenBackAmount ?? 0n),
      },
      refreshedAt:
        newest === null ? null : Temporal.Instant.fromEpochMilliseconds(newest.getTime()),
    };
  }

  /**
   * Every estimate of the days less those of the orders left out: the left-out orders are the few
   * (the caller asks only once most orders count), so their ids are what is worth fetching.
   */
  async estimatedDeliveries(market: MarketContext, currency: string, range: DayRange) {
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId, currency };
    const [all, leftOut] = await Promise.all([
      client.reportingDeliveryCost.count({
        where: { ...scope, paidDay: between(range), costStatus: 'estimate' },
      }),
      client.reportingOrderNetRevenue.findMany({
        where: { ...scope, paidDay: between(range), status: { not: 'counted' } },
        select: { orderId: true },
      }),
    ]);
    let estimates = all;
    for (let from = 0; from < leftOut.length && estimates > 0; from += ID_BATCH) {
      const orderIds = leftOut.slice(from, from + ID_BATCH).map((row) => row.orderId);
      estimates -= await client.reportingDeliveryCost.count({
        where: {
          ...scope,
          paidDay: between(range),
          costStatus: 'estimate',
          orderId: { in: orderIds },
        },
      });
    }
    // Two statements see two moments: an order settling in between must not show a count below 0.
    return Math.max(0, estimates);
  }

  async history(market: MarketContext): Promise<NetRevenueHistory> {
    const rows = await this.prisma.tx(market).reportingBackfillProgress.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        kind: {
          in: [
            NET_REVENUE_BACKFILL_KIND,
            REFERRAL_CREDITS_BACKFILL_KIND,
            ADMIN_CREDITS_BACKFILL_KIND,
            POINTS_CREDITS_BACKFILL_KIND,
          ],
        },
      },
      select: { kind: true, finishedAt: true, failedFacts: true },
    });
    const of = (kind: string): HistoryState => {
      const row = rows.find((candidate) => candidate.kind === kind);
      return {
        finished: row !== undefined && row.finishedAt !== null,
        failedFacts: row?.failedFacts ?? 0,
      };
    };
    return {
      orders: of(NET_REVENUE_BACKFILL_KIND),
      referralCredits: of(REFERRAL_CREDITS_BACKFILL_KIND),
      adminCredits: of(ADMIN_CREDITS_BACKFILL_KIND),
      pointsCredits: of(POINTS_CREDITS_BACKFILL_KIND),
    };
  }
}
