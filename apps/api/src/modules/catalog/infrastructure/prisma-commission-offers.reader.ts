import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommissionOfferRow,
  CommissionOffersReader,
} from '../application/ports/commission-offers.reader';

/**
 * {@link CommissionOffersReader}: the Offers by `(market_id, id)`, their products' published revisions, and
 * the primary category of those and of the revisions they were based on. No join, every statement scoped by
 * `market_id`.
 */
export class PrismaCommissionOffersReader implements CommissionOffersReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    after: Id<'Offer'> | null,
    limit: number,
  ): Promise<readonly CommissionOfferRow[]> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.findMany({
      where: { marketId, deletedAt: null, ...(after === null ? {} : { id: { gt: after } }) },
      select: { id: true, productId: true, sellerId: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    if (offers.length === 0) return [];
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId,
        id: { in: [...new Set(offers.map((offer) => offer.productId))] },
        publishedRevisionId: { not: null },
      },
      select: { id: true, publishedRevisionId: true },
    });
    const revisions = await tx.catalogProductRevision.findMany({
      where: { marketId, id: { in: products.flatMap((row) => row.publishedRevisionId ?? []) } },
      select: {
        ...{ id: true, productId: true, baseRevisionId: true },
        ...{ authorKind: true, actingAdminAccountId: true },
      },
    });
    const ids = revisions.flatMap(({ id, baseRevisionId }) => [id, baseRevisionId ?? []].flat());
    const primaries = await tx.catalogProductRevisionCategory.findMany({
      where: { marketId, revisionId: { in: ids }, isPrimary: true },
      select: { revisionId: true, categoryId: true },
    });
    const categoryOf = new Map(primaries.map((row) => [row.revisionId, row.categoryId] as const));
    const published = new Map(revisions.map((row) => [row.productId, row] as const));
    return offers.map((offer) => {
      const revision = published.get(offer.productId);
      const categoryId = revision === undefined ? undefined : categoryOf.get(revision.id);
      const { baseRevisionId = null } = revision ?? {};
      return {
        offerId: offer.id as Id<'Offer'>,
        productId: offer.productId as Id<'Product'>,
        sellerId: offer.sellerId as Id<'Seller'>,
        categoryId: (categoryId ?? null) as Id<'Category'> | null,
        // Written by the seller, and in another category than the revision it started from.
        chosenBySeller:
          revision?.authorKind === 'seller' &&
          revision.actingAdminAccountId === null &&
          baseRevisionId !== null &&
          categoryOf.get(baseRevisionId) !== categoryId,
      };
    });
  }
}
