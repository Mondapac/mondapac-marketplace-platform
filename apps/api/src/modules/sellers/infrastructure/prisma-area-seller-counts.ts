import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AreaSellerCounts } from '../application/ports/area-seller-counts';

/** {@link AreaSellerCounts} on `sellers.seller_files`, one grouped count in the caller's unit. */
export class PrismaAreaSellerCounts implements AreaSellerCounts {
  constructor(private readonly prisma: PrismaService) {}

  async countsOf(market: MarketContext): Promise<ReadonlyMap<string, number>> {
    const groups = await this.prisma.tx(market).sellersSellerFile.groupBy({
      by: ['serviceAreaCode'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        serviceAreaCode: { not: null },
      },
      _count: { _all: true },
    });
    const counts = new Map<string, number>();
    for (const group of groups) {
      if (group.serviceAreaCode !== null) counts.set(group.serviceAreaCode, group._count._all);
    }
    return counts;
  }
}
