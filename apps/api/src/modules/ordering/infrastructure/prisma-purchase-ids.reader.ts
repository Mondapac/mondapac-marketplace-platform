import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PurchaseIdsReader } from '../application/ports/purchase-ids.reader';
import type { PurchaseIdsRequest } from '../contracts/ordering-purchases.facade';

const windowOf = ({ from, to }: PurchaseIdsRequest) => ({
  gte: new Date(from.epochMilliseconds),
  lt: new Date(to.epochMilliseconds),
});

/** {@link PurchaseIdsReader} on `ordering.orders` and `ordering.refunds`, paged by row id. */
export class PrismaPurchaseIdsReader implements PurchaseIdsReader {
  constructor(private readonly prisma: PrismaService) {}

  async paidOrders(market: MarketContext, request: PurchaseIdsRequest) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'confirmed',
        createdAt: windowOf(request),
        ...(request.after === null ? {} : { id: { gt: request.after } }),
      },
      orderBy: { id: 'asc' },
      take: request.limit + 1,
      select: { id: true },
    });
    const page = rows.slice(0, request.limit);
    return {
      ids: page.map((row) => row.id as Id<'Order'>),
      next: rows.length > request.limit ? page.at(-1)!.id : null,
    };
  }

  async refundedSellerOrders(market: MarketContext, request: PurchaseIdsRequest) {
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        state: 'succeeded',
        requestedAt: windowOf(request),
        ...(request.after === null ? {} : { id: { gt: request.after } }),
      },
      orderBy: { id: 'asc' },
      take: request.limit + 1,
      select: { id: true, sellerOrderId: true },
    });
    const page = rows.slice(0, request.limit);
    return {
      ids: page.map((row) => row.sellerOrderId as Id<'SellerOrder'>),
      next: rows.length > request.limit ? page.at(-1)!.id : null,
    };
  }
}
