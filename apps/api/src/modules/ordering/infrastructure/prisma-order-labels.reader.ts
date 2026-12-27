import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OrderLabelsReader } from '../application/ports/order-labels.reader';
import type { OrderLabelsAnswer } from '../contracts/ordering-order-labels.facade';
import {
  formatOrderReference,
  formatSellerOrderReference,
  type OrderReferenceCode,
  type ParsedOrderReference,
} from '../domain/order-reference';
import { sellerOrderReferenceWhere } from './order-reference-where';

/** {@link OrderLabelsReader} on `ordering.orders` and `ordering.seller_orders`. */
export class PrismaOrderLabelsReader implements OrderLabelsReader {
  constructor(private readonly prisma: PrismaService) {}

  async labelsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    sellerId?: Id<'Seller'>,
  ): Promise<OrderLabelsAnswer> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const orders =
      orderIds.length === 0
        ? []
        : await tx.orderingOrder.findMany({
            where: { marketId, id: { in: [...orderIds] } },
            select: { id: true, reference: true },
          });
    const sellerOrders =
      sellerOrderIds.length === 0
        ? []
        : await tx.orderingSellerOrder.findMany({
            where: {
              marketId,
              id: { in: [...sellerOrderIds] },
              ...(sellerId === undefined ? {} : { sellerId }),
            },
            select: {
              id: true,
              orderId: true,
              position: true,
              order: { select: { reference: true } },
            },
          });
    return {
      orders: new Map(
        orders.map((row) => [
          row.id as Id<'Order'>,
          formatOrderReference(row.reference as OrderReferenceCode),
        ]),
      ),
      sellerOrders: new Map(
        sellerOrders.map((row) => [
          row.id as Id<'SellerOrder'>,
          {
            orderId: row.orderId as Id<'Order'>,
            reference: formatSellerOrderReference(
              row.order.reference as OrderReferenceCode,
              row.position,
            ),
          },
        ]),
      ),
    };
  }

  async orderOf(
    market: MarketContext,
    reference: ParsedOrderReference,
    sellerId?: Id<'Seller'>,
  ): Promise<Id<'Order'> | null> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    if (reference.position === null && sellerId === undefined) {
      const order = await tx.orderingOrder.findFirst({
        where: { marketId, reference: reference.code },
        select: { id: true },
      });
      return (order?.id ?? null) as Id<'Order'> | null;
    }
    const part = await tx.orderingSellerOrder.findFirst({
      where: {
        marketId,
        ...sellerOrderReferenceWhere(reference),
        ...(sellerId === undefined ? {} : { sellerId }),
      },
      select: { orderId: true },
    });
    return (part?.orderId ?? null) as Id<'Order'> | null;
  }
}
