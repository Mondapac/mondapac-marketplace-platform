import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OfferSalesRankStore,
  PaidOrderCursor,
  PaidOrderPage,
  RankedOfferPage,
} from '../application/ports/offer-sales-ranks.store';
import type { SellerPopularityRow, SellerPopularityTier } from '../domain/seller-popularity';
import type { SalesRankPeriod, SalesRankRow } from '../domain/offer-sales-ranks';

/** Rows per insert statement: well under PostgreSQL's 65535 bind-parameter limit (7 columns). */
const INSERT_CHUNK = 5000;

/**
 * {@link OfferSalesRankStore} over `ordering.orders`, `ordering.seller_orders`,
 * `ordering.order_lines`, `ordering.offer_sales_ranks` and `ordering.seller_popularity` through the
 * Market-scoped client (all one module, `market_id` first in every filter).
 */
export class PrismaOfferSalesRankStore implements OfferSalesRankStore {
  constructor(private readonly prisma: PrismaService) {}

  async paidOrders(
    market: MarketContext,
    window: { readonly since: Temporal.Instant; readonly until: Temporal.Instant },
    after: PaidOrderCursor | null,
    take: number,
  ): Promise<PaidOrderPage> {
    const since = new Date(window.since.epochMilliseconds);
    const until = new Date(window.until.epochMilliseconds);
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'confirmed',
        // The lower bound starts at the cursor, so each page's index scan begins there.
        confirmedAt: {
          gte: after === null ? since : new Date(after.confirmedAt.epochMilliseconds),
          lte: until,
        },
        // Keyset `(confirmed_at, id) > (cursor)` over the partial index
        // `orders_market_id_confirmed_at_id_idx` (WHERE status = 'confirmed').
        ...(after === null
          ? {}
          : {
              OR: [
                { confirmedAt: { gt: new Date(after.confirmedAt.epochMilliseconds) } },
                {
                  confirmedAt: new Date(after.confirmedAt.epochMilliseconds),
                  id: { gt: after.orderId },
                },
              ],
            }),
      },
      select: { id: true, accountId: true, confirmedAt: true },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
      take,
    });
    // The children by a plain `order_id IN (...)` under `market_id =`, not through the relation:
    // the composite relation key makes Prisma send `market_id IN (...)` as well, a much slower plan
    // (measured on 600k orders). Lines by (market_id, order_id); seller orders by
    // (market_id, order_id, seller_id).
    const orderIds = rows.map((row) => row.id);
    const lines =
      orderIds.length === 0
        ? []
        : await this.prisma.tx(market).orderingOrderLine.findMany({
            where: { marketId: market.marketId, orderId: { in: orderIds } },
            select: { orderId: true, offerId: true, sellerOrderId: true },
          });
    const parts =
      orderIds.length === 0
        ? []
        : await this.prisma.tx(market).orderingSellerOrder.findMany({
            where: { marketId: market.marketId, orderId: { in: orderIds } },
            select: { id: true, sellerId: true, cancelledAt: true },
          });
    // A cancelled part (rejected, cancelled by the buyer, the platform or an admin) is no sale.
    const sellerOf = new Map<string, string>();
    for (const part of parts) if (part.cancelledAt === null) sellerOf.set(part.id, part.sellerId);
    const linesOf = new Map<string, { offerId: string; sellerId: string }[]>();
    for (const line of lines) {
      const sellerId = sellerOf.get(line.sellerOrderId);
      if (sellerId === undefined) continue;
      const list = linesOf.get(line.orderId);
      if (list === undefined) linesOf.set(line.orderId, [{ offerId: line.offerId, sellerId }]);
      else list.push({ offerId: line.offerId, sellerId });
    }
    const orders = rows.map((row) => {
      if (row.confirmedAt === null) throw new Error('A confirmed order without its time');
      return {
        accountId: row.accountId,
        confirmedAtMs: row.confirmedAt.getTime(),
        lines: linesOf.get(row.id) ?? [],
      };
    });
    const last = rows[rows.length - 1];
    return {
      orders,
      next:
        last === undefined || rows.length < take || last.confirmedAt === null
          ? null
          : {
              confirmedAt: Temporal.Instant.fromEpochMilliseconds(last.confirmedAt.getTime()),
              orderId: last.id,
            },
    };
  }

  async replaceRanks(
    market: MarketContext,
    rows: readonly SalesRankRow[],
    computedAt: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    await tx.orderingOfferSalesRank.deleteMany({ where: { marketId: market.marketId } });
    const stamp = new Date(computedAt.epochMilliseconds);
    const data = rows.map((row) => ({
      marketId: market.marketId,
      tenantId: market.tenantId,
      period: row.period,
      rank: row.rank,
      offerId: row.offerId,
      buyers: row.buyers,
      computedAt: stamp,
    }));
    for (let at = 0; at < data.length; at += INSERT_CHUNK) {
      await tx.orderingOfferSalesRank.createMany({ data: data.slice(at, at + INSERT_CHUNK) });
    }
    return data.length;
  }

  async replaceSellerTiers(
    market: MarketContext,
    rows: readonly SellerPopularityRow[],
    computedAt: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    await tx.orderingSellerPopularity.deleteMany({ where: { marketId: market.marketId } });
    const stamp = new Date(computedAt.epochMilliseconds);
    const data = rows.map((row) => ({
      marketId: market.marketId,
      tenantId: market.tenantId,
      sellerId: row.sellerId,
      tier: row.tier,
      computedAt: stamp,
    }));
    for (let at = 0; at < data.length; at += INSERT_CHUNK) {
      await tx.orderingSellerPopularity.createMany({ data: data.slice(at, at + INSERT_CHUNK) });
    }
    return data.length;
  }

  async sellerTiers(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerPopularityTier>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).orderingSellerPopularity.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
      select: { sellerId: true, tier: true },
    });
    return new Map(
      rows.map((row) => [row.sellerId as Id<'Seller'>, row.tier as SellerPopularityTier]),
    );
  }

  async rankedOffers(
    market: MarketContext,
    period: SalesRankPeriod,
    afterRank: number,
    limit: number,
  ): Promise<RankedOfferPage> {
    // One more than asked, to know whether a next page exists; the primary key serves the scan.
    const rows = await this.prisma.tx(market).orderingOfferSalesRank.findMany({
      where: { marketId: market.marketId, period, rank: { gt: afterRank } },
      select: { rank: true, offerId: true },
      orderBy: { rank: 'asc' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      offerIds: page.map((row) => row.offerId as Id<'Offer'>),
      nextAfterRank: rows.length > limit ? (page[page.length - 1]?.rank ?? null) : null,
    };
  }
}
