import { isDangerousGoodsClass, isStorageTemperature } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OfferShippingSafety,
  OfferShippingSafetyReader,
} from '../application/ports/offer-shipping-safety.reader';

/**
 * {@link OfferShippingSafetyReader}: the Offers by `(market_id, id)`, their products' PUBLISHED
 * revision, then that revision's storage temperature and dangerous-goods class. Three statements,
 * no join, every one scoped by `market_id` (as `offerTaxCategories`).
 */
export class PrismaOfferShippingSafetyReader implements OfferShippingSafetyReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferShippingSafety>> {
    const result = new Map<Id<'Offer'>, OfferShippingSafety>();
    if (offerIds.length === 0) return result;
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.findMany({
      where: { marketId: market.marketId, id: { in: [...offerIds] }, status: { not: 'deleted' } },
      select: { id: true, productId: true },
    });
    if (offers.length === 0) return result;
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...new Set(offers.map((o) => o.productId))] },
        publishedRevisionId: { not: null },
      },
      select: { id: true, publishedRevisionId: true },
    });
    const revisionOf = new Map<string, string>();
    for (const row of products) {
      if (row.publishedRevisionId !== null) revisionOf.set(row.id, row.publishedRevisionId);
    }
    if (revisionOf.size === 0) return result;
    const revisions = await tx.catalogProductRevision.findMany({
      where: { marketId: market.marketId, id: { in: [...new Set(revisionOf.values())] } },
      select: { id: true, storageTemperature: true, dangerousGoods: true },
    });
    const fieldsOf = new Map<string, OfferShippingSafety>(
      revisions.map((row) => [
        row.id,
        {
          storageTemperature: isStorageTemperature(row.storageTemperature)
            ? row.storageTemperature
            : null,
          dangerousGoods: isDangerousGoodsClass(row.dangerousGoods) ? row.dangerousGoods : null,
        },
      ]),
    );
    for (const offer of offers) {
      const revisionId = revisionOf.get(offer.productId);
      const fields = revisionId === undefined ? undefined : fieldsOf.get(revisionId);
      if (fields !== undefined) result.set(offer.id as Id<'Offer'>, fields);
    }
    return result;
  }
}
