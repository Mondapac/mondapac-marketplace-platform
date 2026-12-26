import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PurchaseIdsReader } from '../application/ports/purchase-ids.reader';
import { paidGoodsOf } from '../domain/paid-goods';
import {
  MAX_PURCHASE_IDS,
  type BuyerOrdersRequest,
  type PurchaseIdsRequest,
  type PurchasedOffers,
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

const PARTS = {
  sellerOrders: { select: { id: true, sellerId: true } },
  lines: {
    select: {
      sellerOrderId: true,
      offerId: true,
      lineAmount: true,
      discountAmount: true,
      taxInclusive: true,
      taxAmount: true,
    },
  },
} satisfies Prisma.OrderingOrderSelect;
type PartsRow = Prisma.OrderingOrderGetPayload<{ select: typeof PARTS }>;

const linesOf = (order: PartsRow, sellerOrderId: string) =>
  order.lines.filter((line) => line.sellerOrderId === sellerOrderId);
const offersOf = (order: PartsRow): PurchasedOffers[] =>
  order.sellerOrders.map(({ id, sellerId }) => ({
    sellerOrderId: id as Id<'SellerOrder'>,
    sellerId: sellerId as Id<'Seller'>,
    offerIds: [...new Set(linesOf(order, id).map(({ offerId }) => offerId as Id<'Offer'>))],
  }));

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

  async purchaseHistory(market: MarketContext, orderId: Id<'Order'>) {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const order = await tx.orderingOrder.findFirst({
      where: { marketId, id: orderId },
      select: { accountId: true, status: true, confirmedAt: true, ...PARTS },
    });
    if (order === null) return null;
    const { accountId, confirmedAt } = order;
    if (order.status !== 'confirmed' || confirmedAt === null) return 'unpaid';
    const earlier = await tx.orderingOrder.findMany({
      where: {
        marketId,
        accountId,
        status: 'confirmed',
        // Of two paid in one moment, the lower id was first: never each before the other.
        OR: [{ confirmedAt: { lt: confirmedAt } }, { confirmedAt, id: { lt: orderId } }],
      },
      orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
      take: MAX_PURCHASE_IDS,
      select: PARTS,
    });
    const refunds = await tx.orderingRefund.groupBy({
      by: ['sellerOrderId'],
      where: {
        marketId,
        sellerOrderId: { in: earlier.flatMap((one) => one.sellerOrders.map(({ id }) => id)) },
        state: 'succeeded',
      },
      _sum: { grossAmount: true, shippingGrossAmount: true },
    });
    const refunded = new Map(
      refunds.map(({ sellerOrderId, _sum }) => [
        sellerOrderId,
        (_sum.grossAmount ?? 0n) - (_sum.shippingGrossAmount ?? 0n),
      ]),
    );
    return {
      parts: offersOf(order),
      before: earlier.flatMap((one) =>
        offersOf(one).filter(({ sellerOrderId }) => {
          const back = refunded.get(sellerOrderId) ?? 0n;
          // An amount that is not known counts as kept.
          return back <= 0n || back < (paidGoodsOf(linesOf(one, sellerOrderId)) ?? back + 1n);
        }),
      ),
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
