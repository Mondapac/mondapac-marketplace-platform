import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ShowcaseDocumentsReader,
  ShowcaseRating,
} from '../application/ports/showcase-sources';
import type { OfferHit } from '../domain/offer-document';
import { hitOf, SELECT } from './prisma-shelf-documents.reader';

/**
 * {@link ShowcaseDocumentsReader} on `search.offer_documents` and `search.product_ratings`,
 * `market_id` first in every `where`. Prisma only (no raw SQL): each read is one indexed query.
 */
export class PrismaShowcaseDocumentsReader implements ShowcaseDocumentsReader {
  constructor(private readonly prisma: PrismaService) {}

  async newest(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[] | null,
    limit: number,
  ): Promise<readonly OfferHit[]> {
    const rows = await this.prisma.tx(market).searchOfferDocument.findMany({
      where: {
        marketId: market.marketId,
        ...(categoryIds === null ? {} : { categoryIds: { hasSome: [...categoryIds] } }),
      },
      orderBy: [{ listedAt: 'desc' }, { offerId: 'asc' }],
      take: limit,
      select: SELECT,
    });
    return rows.map(hitOf);
  }

  async listedAt(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, number>> {
    if (offerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).searchOfferDocument.findMany({
      where: { marketId: market.marketId, offerId: { in: [...new Set(offerIds)] } },
      select: { offerId: true, listedAt: true },
    });
    return new Map(rows.map((row) => [row.offerId as Id<'Offer'>, row.listedAt.getTime()]));
  }

  async topRatedProductIds(
    market: MarketContext,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).searchProductRating.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ bayesTimes1000: 'desc' }, { ratingCount: 'desc' }, { productId: 'asc' }],
      take: limit,
      select: { productId: true },
    });
    return rows.map((row) => row.productId as Id<'Product'>);
  }

  async ratings(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, ShowcaseRating>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).searchProductRating.findMany({
      where: { marketId: market.marketId, productId: { in: [...new Set(productIds)] } },
      select: { productId: true, ratingCount: true, ratingSum: true },
    });
    return new Map(
      rows.map((row) => [
        row.productId as Id<'Product'>,
        { count: row.ratingCount, sum: row.ratingSum },
      ]),
    );
  }
}
