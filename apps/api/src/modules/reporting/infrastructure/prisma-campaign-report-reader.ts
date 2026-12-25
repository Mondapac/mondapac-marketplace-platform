import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CampaignReportReader } from '../application/ports/campaign-report-reader';
import type { CampaignNetGroup, CampaignSellerOrder } from '../domain/campaign-report';
import { NET_REVENUE_STATUSES } from '../domain/order-net-revenue';
import type { DayRange } from '../domain/period';
import { dayToDate } from './prisma-fact-store';

/**
 * Ids of one statement: under PostgreSQL's 65,535 bind parameters, and large because every batch
 * reads the campaign's days again.
 */
const ID_BATCH = 25_000;

const daysOf = (range: DayRange) => ({ gte: dayToDate(range.from), lte: dayToDate(range.to) });

function* batchesOf(ids: readonly string[]): Generator<string[]> {
  for (let from = 0; from < ids.length; from += ID_BATCH) yield ids.slice(from, from + ID_BATCH);
}

/**
 * {@link CampaignReportReader}: `reporting.discount_uses` by its key and `seller_orders` by
 * `(market_id, paid_day)`, as it has no index by order. `refunds` and `order_net_revenue` are asked by
 * seller order and order; for many ids PostgreSQL reads those tables whole, which is faster. One batch
 * after another, so a large campaign never takes more than one connection.
 */
export class PrismaCampaignReportReader implements CampaignReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async usesOf(
    market: MarketContext,
    currency: string,
    discountKeys: readonly string[],
    range: DayRange,
    limit: number,
  ) {
    if (discountKeys.length === 0) return [];
    const { marketId, tenantId } = market;
    const rows = await this.prisma.tx(market).reportingDiscountUse.findMany({
      where: {
        marketId,
        tenantId,
        currency,
        discountKey: { in: [...discountKeys] },
        confirmedDay: daysOf(range),
      },
      select: {
        orderId: true,
        sellerOrderId: true,
        confirmedAt: true,
        released: true,
        platformShare: true,
        sellerShare: true,
        returnedPlatformShare: true,
        returnedSellerShare: true,
      },
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.orderId,
      sellerOrderId: row.sellerOrderId,
      confirmedAt: Temporal.Instant.fromEpochMilliseconds(row.confirmedAt.getTime()),
      released: row.released,
      platformShare: row.platformShare - row.returnedPlatformShare,
      sellerShare: row.sellerShare - row.returnedSellerShare,
    }));
  }

  async sellerOrdersOf(
    market: MarketContext,
    currency: string,
    orderIds: readonly string[],
    range: DayRange,
  ) {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const found: CampaignSellerOrder[] = [];
    for (const batch of batchesOf(orderIds)) {
      const rows = await tx.reportingSellerOrder.findMany({
        where: { marketId, tenantId, currency, paidDay: daysOf(range), orderId: { in: batch } },
        select: {
          orderId: true,
          sellerOrderId: true,
          goodsAmount: true,
          goodsTaxAmount: true,
          cancelledAt: true,
          buyerFirstOrder: true,
        },
      });
      const refunded = new Map<string, bigint>();
      for (const sellerOrderIds of batchesOf(rows.map((row) => row.sellerOrderId))) {
        const sums = await tx.reportingRefund.groupBy({
          by: ['sellerOrderId'],
          where: { marketId, tenantId, currency, sellerOrderId: { in: sellerOrderIds } },
          _sum: { amount: true, shippingAmount: true },
        });
        for (const { sellerOrderId, _sum: sum } of sums) {
          refunded.set(sellerOrderId, (sum.amount ?? 0n) - (sum.shippingAmount ?? 0n));
        }
      }
      for (const row of rows) {
        found.push({
          orderId: row.orderId,
          sellerOrderId: row.sellerOrderId,
          goods: row.goodsAmount,
          goodsTax: row.goodsTaxAmount,
          refundedGoods: refunded.get(row.sellerOrderId) ?? 0n,
          cancelled: row.cancelledAt !== null,
          buyerFirstOrder: row.buyerFirstOrder,
        });
      }
    }
    return found;
  }

  async netOf(market: MarketContext, currency: string, orderIds: readonly string[]) {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const groups: CampaignNetGroup[] = [];
    for (const batch of batchesOf(orderIds)) {
      const rows = await tx.reportingOrderNetRevenue.groupBy({
        by: ['status'],
        where: { marketId, tenantId, currency, orderId: { in: batch } },
        _count: { _all: true },
        _sum: { netAmount: true, gmvAmount: true },
      });
      for (const row of rows) {
        const status = NET_REVENUE_STATUSES.find((known) => known === row.status);
        if (status === undefined) throw new Error('reporting: unknown net revenue status');
        groups.push({
          status,
          orders: row._count._all,
          gmv: row._sum.gmvAmount ?? 0n,
          net: row._sum.netAmount ?? 0n,
        });
      }
    }
    return groups;
  }
}
