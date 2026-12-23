import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WaitingOrdersReader } from '../application/ports/waiting-orders.reader';
import type { DeliveryMethod } from '../domain/delivery-method';
import type { WaitingOrdersOfMethod } from '../domain/waiting-orders';
import { awaitingWhere, toDate, toInstant } from './prisma-work-queue-count.reader';

/**
 * {@link WaitingOrdersReader} over Prisma: one grouped read. Every open seller panel asks it twice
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
      where: {
        ...awaitingWhere(market, { sellerId }),
        OR: [{ acceptBy: null }, { acceptBy: { gt: toDate(now) } }],
      },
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
}
