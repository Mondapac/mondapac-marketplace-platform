import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PurchaseIdsReader } from '../application/ports/purchase-ids.reader';
import {
  MAX_PURCHASE_IDS,
  type BuyerOrdersRequest,
  type PurchaseIdsRequest,
} from '../contracts/ordering-purchases.facade';

/**
 * No refund takes longer to succeed. `settled_at` has no index of its own, so the index on the
 * requested time bounds the read.
 */
const LONGEST_REFUND = { hours: 90 * 24 };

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
        settledAt: windowOf(request),
        requestedAt: {
          gte: new Date(request.from.subtract(LONGEST_REFUND).epochMilliseconds),
          lt: new Date(request.to.epochMilliseconds),
        },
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

  async moneyOnItsWayBack(market: MarketContext, { accountId, since }: BuyerOrdersRequest) {
    const { marketId } = market;
    const orders = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId,
        accountId,
        status: 'confirmed',
        createdAt: { gte: new Date(since.epochMilliseconds) },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_PURCHASE_IDS,
      select: { id: true },
    });
    const orderIds = orders.map(({ id }) => id as Id<'Order'>);
    if (orderIds.length === 0) return { refundPending: false, orderIds };
    // By the parts of the orders: refunds are indexed by seller order.
    const parts = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: { marketId, orderId: { in: orderIds } },
      select: { id: true },
    });
    const pending = await this.prisma.tx(market).orderingRefund.findFirst({
      where: { marketId, sellerOrderId: { in: parts.map(({ id }) => id) }, state: 'pending' },
      select: { id: true },
    });
    return { refundPending: pending !== null, orderIds };
  }
}
