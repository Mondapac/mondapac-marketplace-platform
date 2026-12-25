import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ActiveOfferCountsReader } from '../application/ports/active-offer-counts.reader';

/** {@link ActiveOfferCountsReader}: one grouped count over `catalog.offers`. */
export class PrismaActiveOfferCountsReader implements ActiveOfferCountsReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, number>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).catalogOffer.groupBy({
      by: ['sellerId'],
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        // Every listed Offer is published (CHECK); said again so that the partial index fits.
        status: 'published',
        listed: true,
      },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.sellerId as Id<'Seller'>, row._count._all]));
  }
}
