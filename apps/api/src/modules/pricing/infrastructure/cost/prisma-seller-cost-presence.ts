import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';

/**
 * Which of these sellers has a Cost at all, for the purge of abandoned applications (seller sign-up PR
 * 0.6b): only an approved seller can set one. Ids only: no amount leaves `cost/` (pricing design 6.5).
 */
export class PrismaSellerCostPresence {
  constructor(private readonly prisma: PrismaService) {}

  async sellersWithCost(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly Id<'Seller'>[]> {
    const rows = await this.prisma.tx(market).pricingCostSeries.groupBy({
      by: ['sellerId'],
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }
}
