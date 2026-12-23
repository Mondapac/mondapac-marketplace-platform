import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WaitingOrdersReader } from '../application/ports/waiting-orders.reader';
import type { CounterOrderRecord } from '../domain/counter-orders';
import type { DeliveryMethod } from '../domain/delivery-method';
import { formatSellerOrderReference, type OrderReferenceCode } from '../domain/order-reference';
import type { WaitingOrdersOfMethod } from '../domain/waiting-orders';
import { awaitingWhere, toDate, toInstant } from './prisma-work-queue-count.reader';

/** The seller's orders that still wait: an order past its deadline is about to be cancelled. */
const waitingWhere = (market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant) => ({
  ...awaitingWhere(market, { sellerId }),
  OR: [{ acceptBy: null }, { acceptBy: { gt: toDate(now) } }],
});

/**
 * {@link WaitingOrdersReader} over Prisma: one grouped read for the ring. Every open seller panel asks it twice
 * a minute, so it stays on the partial index (market_id, seller_id) of the seller's open paid
 * orders (`seller_orders_market_id_seller_id_open_idx`), which {@link awaitingWhere} implies.
 */
export class PrismaWaitingOrdersReader implements WaitingOrdersReader {
  constructor(private readonly prisma: PrismaService) {}

  async ofSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<readonly WaitingOrdersOfMethod[]> {
    const groups = await this.prisma.tx(market).orderingSellerOrder.groupBy({
      by: ['deliveryMethod'],
      where: waitingWhere(market, sellerId, now),
      _count: { _all: true },
      _min: { acceptBy: true },
      _max: { paidAt: true },
    });
    return groups.map((group) => ({
      method: group.deliveryMethod as DeliveryMethod,
      count: group._count._all,
      nearestAcceptBy: group._min.acceptBy === null ? null : toInstant(group._min.acceptBy),
      // Never null: only paid orders are read.
      newestPaidAt: toInstant(group._max.paidAt!),
    }));
  }

  /** Named columns only: the customer, the address, the note and every amount stay in the store. */
  async counterOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    limit: number,
  ): Promise<{ readonly waiting: number; readonly orders: readonly CounterOrderRecord[] }> {
    const orders = this.prisma.tx(market).orderingSellerOrder;
    const where = waitingWhere(market, sellerId, now);
    const [waiting, rows] = await Promise.all([
      orders.count({ where }),
      orders.findMany({
        where,
        orderBy: [{ acceptBy: { sort: 'asc', nulls: 'last' } }, { paidAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: {
          id: true,
          position: true,
          deliveryMethod: true,
          acceptBy: true,
          order: { select: { reference: true } },
          lines: {
            orderBy: { id: 'asc' },
            select: {
              offerId: true,
              variantId: true,
              quantity: true,
              refundLines: {
                where: { refund: { state: { not: 'failed' } } },
                select: { quantity: true },
              },
            },
          },
        },
      }),
    ]);
    return {
      waiting,
      orders: rows.map((row) => ({
        sellerOrderId: row.id as Id<'SellerOrder'>,
        reference: formatSellerOrderReference(
          row.order.reference as OrderReferenceCode,
          row.position,
        ),
        method: row.deliveryMethod as DeliveryMethod,
        acceptBy: row.acceptBy === null ? null : toInstant(row.acceptBy),
        lines: row.lines
          .map((line) => ({
            offerId: line.offerId as Id<'Offer'>,
            variantId: line.variantId as Id<'Variant'>,
            quantity: line.refundLines.reduce((left, r) => left - r.quantity, line.quantity),
          }))
          .filter((line) => line.quantity > 0),
      })),
    };
  }
}
