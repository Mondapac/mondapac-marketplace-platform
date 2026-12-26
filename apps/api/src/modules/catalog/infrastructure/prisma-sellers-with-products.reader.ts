import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellersWithProductsReader } from '../application/ports/sellers-with-products.reader';

/**
 * {@link SellersWithProductsReader}: two grouped statements scoped by `market_id`, one over the
 * sellers' Offers and one over their own products, each on its index by seller.
 */
export class PrismaSellersWithProductsReader implements SellersWithProductsReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>> {
    if (sellerIds.length === 0) return new Set();
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.groupBy({
      by: ['sellerId'],
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        status: { not: 'deleted' },
      },
    });
    const products = await tx.catalogProduct.groupBy({
      by: ['ownerSellerId'],
      where: {
        marketId: market.marketId,
        ownerSellerId: { in: [...sellerIds] },
        status: { not: 'discarded' },
      },
    });
    return new Set(
      [...offers.map((row) => row.sellerId), ...products.map((row) => row.ownerSellerId)].filter(
        (sellerId): sellerId is Id<'Seller'> => sellerId !== null,
      ),
    );
  }

  async firstOnSale(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Temporal.Instant>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).catalogOffer.groupBy({
      by: ['sellerId'],
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        firstPublishedAt: { not: null },
      },
      _min: { firstPublishedAt: true },
    });
    return new Map(
      rows.flatMap(({ sellerId, _min: { firstPublishedAt } }) =>
        firstPublishedAt === null
          ? []
          : [
              [
                sellerId as Id<'Seller'>,
                Temporal.Instant.fromEpochMilliseconds(firstPublishedAt.getTime()),
              ] as const,
            ],
      ),
    );
  }
}
