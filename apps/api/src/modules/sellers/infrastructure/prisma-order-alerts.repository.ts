import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OrderAlertsRepository,
  StoredOrderAlerts,
} from '../application/ports/order-alerts.repository';
import type { OrderAlertTone, OrderAlertVolume, ShopOrderAlerts } from '../domain/order-alerts';

/** {@link OrderAlertsRepository} on `sellers.seller_order_alerts`; the CHECKs hold the values. */
export class PrismaOrderAlertsRepository implements OrderAlertsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, sellerId: Id<'Seller'>): Promise<StoredOrderAlerts | null> {
    const row = await this.prisma.tx(market).sellersSellerOrderAlerts.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { tone: true, volume: true, repeatUntilAnswered: true, version: true },
    });
    return row === null
      ? null
      : {
          tone: row.tone as OrderAlertTone | null,
          volume: row.volume as OrderAlertVolume | null,
          repeat: row.repeatUntilAnswered,
          version: row.version,
        };
  }

  async save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: ShopOrderAlerts & {
      readonly expectedVersion: number;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<number | null> {
    const table = this.prisma.tx(market).sellersSellerOrderAlerts;
    const version = change.expectedVersion + 1;
    const data = {
      tone: change.tone,
      volume: change.volume,
      repeatUntilAnswered: change.repeat,
      version,
      updatedAt: new Date(change.at.epochMilliseconds),
      updatedByAccountId: change.by,
    };
    const { count } =
      change.expectedVersion === 0
        ? await table.createMany({
            data: [{ marketId: market.marketId, tenantId: market.tenantId, sellerId, ...data }],
            // Two first saves at once: the later one writes nothing and is stale.
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: { marketId: market.marketId, sellerId, version: change.expectedVersion },
            data,
          });
    return count === 0 ? null : version;
  }
}
