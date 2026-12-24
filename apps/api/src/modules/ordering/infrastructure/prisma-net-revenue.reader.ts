import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { NetRevenueReader } from '../application/ports/net-revenue.reader';
import { reportAmount } from '../application/report-facts';
import type {
  NetRevenueLine,
  NetRevenueRefund,
  NetRevenueRefundLine,
  NetRevenueSellerOrder,
  OrderNetRevenueFacts,
} from '../contracts/ordering-reporting.facade';
import type { LedgerState } from '../domain/order';
import type { LossBearer } from '../domain/refund';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Adds `item` to the list of `key`, keeping the order the rows came in. */
function push<T>(lists: Map<string, T[]>, key: string, item: T): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [item]);
  else list.push(item);
}

/**
 * {@link NetRevenueReader} on `ordering.orders` (by primary key), their seller orders (by the
 * `(market_id, order_id, seller_id)` key), order lines and succeeded refunds (by their
 * `(market_id, seller_order_id)` indexes) and refund lines (by primary key), `market_id` in every
 * statement: five reads for a whole batch.
 *
 * A read-only unit opens no transaction, so the reads see different moments. The seller orders come
 * first: one marked in the ledger meanwhile still shows `pending`, and the order waits instead of
 * being counted too early.
 */
export class PrismaNetRevenueReader implements NetRevenueReader {
  constructor(private readonly prisma: PrismaService) {}

  async factsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderNetRevenueFacts[]> {
    if (orderIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const marketId = market.marketId;
    const orders = await tx.orderingOrder.findMany({
      where: {
        marketId,
        id: { in: [...orderIds] },
        status: 'confirmed',
        confirmedAt: { not: null },
      },
      select: { id: true, currency: true, confirmedAt: true },
      orderBy: { id: 'asc' },
    });
    if (orders.length === 0) return [];
    const parts = await tx.orderingSellerOrder.findMany({
      where: { marketId, orderId: { in: orders.map((order) => order.id) } },
      select: { id: true, orderId: true, sellerId: true, ledgerState: true },
      orderBy: { id: 'asc' },
    });
    const partIds = parts.map((part) => part.id);
    const [lineRows, refundRows] = await Promise.all([
      tx.orderingOrderLine.findMany({
        where: { marketId, sellerOrderId: { in: partIds } },
        select: {
          id: true,
          sellerOrderId: true,
          quantity: true,
          lineAmount: true,
          discountAmount: true,
          discountPlatformShare: true,
          taxAmount: true,
          taxInclusive: true,
        },
        orderBy: { id: 'asc' },
      }),
      tx.orderingRefund.findMany({
        where: { marketId, sellerOrderId: { in: partIds }, state: 'succeeded' },
        select: {
          id: true,
          orderId: true,
          sellerOrderId: true,
          lossBearer: true,
          ledgerRecordedAt: true,
        },
        orderBy: { id: 'asc' },
      }),
    ]);
    const refundLineRows =
      refundRows.length === 0
        ? []
        : await tx.orderingRefundLine.findMany({
            where: { marketId, refundId: { in: refundRows.map((refund) => refund.id) } },
            select: {
              refundId: true,
              orderLineId: true,
              quantity: true,
              grossAmount: true,
              taxAmount: true,
            },
            orderBy: [{ refundId: 'asc' }, { orderLineId: 'asc' }],
          });

    const lines = new Map<string, NetRevenueLine[]>();
    for (const row of lineRows) {
      push(lines, row.sellerOrderId, {
        orderLineId: row.id as Id<'OrderLine'>,
        quantity: row.quantity,
        goods: reportAmount(row.lineAmount - row.discountAmount, row.taxAmount, row.taxInclusive),
        taxInclusive: row.taxInclusive,
        platformDiscount: row.discountPlatformShare,
      });
    }
    const sellerOrders = new Map<string, NetRevenueSellerOrder[]>();
    for (const row of parts) {
      push(sellerOrders, row.orderId, {
        sellerOrderId: row.id as Id<'SellerOrder'>,
        sellerId: row.sellerId as Id<'Seller'>,
        // The CHECKs hold the state, and the loss bearer below, to their closed lists.
        ledgerState: row.ledgerState as LedgerState,
        lines: lines.get(row.id) ?? [],
      });
    }
    const refundLines = new Map<string, NetRevenueRefundLine[]>();
    for (const row of refundLineRows) {
      push(refundLines, row.refundId, {
        orderLineId: row.orderLineId as Id<'OrderLine'>,
        quantity: row.quantity,
        goods: { amount: row.grossAmount, tax: row.taxAmount },
      });
    }
    const refunds = new Map<string, NetRevenueRefund[]>();
    for (const row of refundRows) {
      push(refunds, row.orderId, {
        refundId: row.id as Id<'Refund'>,
        sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
        lossBearer: row.lossBearer as LossBearer,
        ledgerRecordedAt: row.ledgerRecordedAt === null ? null : toInstant(row.ledgerRecordedAt),
        lines: refundLines.get(row.id) ?? [],
      });
    }
    return orders.map((order) => {
      // The WHERE keeps paid orders only.
      if (order.confirmedAt === null) throw new Error('ordering: a paid order without its time');
      return {
        orderId: order.id as Id<'Order'>,
        currency: order.currency,
        paidAt: toInstant(order.confirmedAt),
        sellerOrders: sellerOrders.get(order.id) ?? [],
        refunds: refunds.get(order.id) ?? [],
      };
    });
  }
}
