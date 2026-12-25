import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { TodayReader } from '../application/ports/today-reader';
import type { DaySoFar, OrdersSoFar, SalesSoFar } from '../domain/today-so-far';
import { dayToDate } from './prisma-fact-store';

const paidIn = (market: MarketContext, currency: string, { day, before }: DaySoFar) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
  currency,
  paidDay: dayToDate(day),
  ...(before === null ? {} : { paidAt: { lt: new Date(before.epochMilliseconds) } }),
});

/**
 * {@link TodayReader} on `reporting.seller_orders`: one day of the index
 * `(market_id, paid_day, seller_id)`; the time, tenant and currency are checked on the row.
 */
export class PrismaTodayReader implements TodayReader {
  constructor(private readonly prisma: PrismaService) {}

  async salesOf(market: MarketContext, currency: string, part: DaySoFar): Promise<SalesSoFar> {
    const read = await this.prisma.tx(market).reportingSellerOrder.aggregate({
      where: paidIn(market, currency, part),
      _count: { _all: true },
      _sum: { goodsAmount: true },
    });
    return { sellerOrders: read._count._all, goodsAmount: read._sum.goodsAmount ?? 0n };
  }

  async ordersOf(market: MarketContext, currency: string, part: DaySoFar): Promise<OrdersSoFar> {
    const where = paidIn(market, currency, part);
    const orders = this.prisma.tx(market).reportingSellerOrder;
    const [sellerOrders, firsts] = await Promise.all([
      orders.count({ where }),
      // A checkout with several sellers has several rows: one per order, as New buyers counts them.
      orders.groupBy({ by: ['orderId'], where: { ...where, buyerFirstOrder: true } }),
    ]);
    return { sellerOrders, firstTimeBuyers: firsts.length };
  }
}
