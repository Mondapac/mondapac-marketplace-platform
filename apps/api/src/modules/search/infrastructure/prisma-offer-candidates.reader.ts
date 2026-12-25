import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CandidateScope,
  OfferCandidatesReader,
} from '../application/ports/offer-candidates.reader';
import type { OfferHit } from '../domain/offer-document';
import { hitOf, SELECT } from './prisma-shelf-documents.reader';

/** {@link OfferCandidatesReader} on `search.offer_documents`, `market_id` first in the `where`. */
export class PrismaOfferCandidatesReader implements OfferCandidatesReader {
  constructor(private readonly prisma: PrismaService) {}

  async candidates(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
    scopes: readonly CandidateScope[],
    limit: number,
  ): Promise<readonly OfferHit[]> {
    if (offerIds.length === 0 && scopes.length === 0) return [];
    const rows = await this.prisma.tx(market).searchOfferDocument.findMany({
      where: {
        marketId: market.marketId,
        OR: [
          ...(offerIds.length === 0 ? [] : [{ offerId: { in: [...offerIds] } }]),
          ...scopes.map(({ sellerIds, productIds, categoryIds }) => ({
            // A scope of every product has no part of its own, and Prisma matches nothing by `{}`.
            marketId: market.marketId,
            ...(sellerIds === null ? {} : { sellerId: { in: [...sellerIds] } }),
            ...(productIds === null ? {} : { productId: { in: [...productIds] } }),
            ...(categoryIds === null ? {} : { categoryIds: { hasSome: [...categoryIds] } }),
          })),
        ],
      },
      orderBy: [{ listedAt: 'desc' }, { offerId: 'asc' }],
      take: limit,
      select: SELECT,
    });
    return rows.map(hitOf);
  }
}
