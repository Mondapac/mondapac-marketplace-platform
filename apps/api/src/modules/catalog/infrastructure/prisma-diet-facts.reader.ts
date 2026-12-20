import { ALLERGEN_CODES, FOOD_FACTS_FIELDS } from '@mondapac/shared-kernel';
import type { AttributeValues, Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DietFactsReader,
  DietFactsReviewRow,
  DietFactsSource,
} from '../application/ports/diet-facts';
import type { DietReviewDecision } from '../domain/diet-review';
import { OFFER_HANDLINGS, type OfferHandling } from '../domain/offer-handling';
import { loadSearchDefinitions } from './search-definitions.loader';

const valuesOf = (value: unknown): AttributeValues | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as AttributeValues)
    : null;

/** A stored handling, or null for none or an unknown value (both count as handled on site). */
const handlingOf = (value: string | null): OfferHandling | null =>
  value !== null && (OFFER_HANDLINGS as readonly string[]).includes(value)
    ? (value as OfferHandling)
    : null;

/**
 * {@link DietFactsReader} over Prisma, in the caller's read-only unit: catalog's own Offers,
 * products, revisions, Diet review rows and attribute definitions, one statement each, no join,
 * all by `market_id`.
 */
export class PrismaDietFactsReader implements DietFactsReader {
  constructor(private readonly prisma: PrismaService) {}

  async sources(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<readonly DietFactsSource[]> {
    if (offerIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.findMany({
      where: { marketId: market.marketId, id: { in: [...offerIds] }, status: 'published' },
      select: { id: true, productId: true, sellerId: true, handling: true },
    });
    if (offers.length === 0) return [];
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...new Set(offers.map((offer) => offer.productId))] },
        status: 'published',
      },
      select: { id: true, publishedRevisionId: true },
    });
    const revisionOf = new Map(
      products.flatMap((product) =>
        product.publishedRevisionId === null ? [] : [[product.id, product.publishedRevisionId]],
      ),
    );
    const revisions = await tx.catalogProductRevision.findMany({
      where: { marketId: market.marketId, id: { in: [...new Set(revisionOf.values())] } },
      select: { id: true, attributeValues: true },
    });
    const valuesById = new Map(revisions.map((row) => [row.id, valuesOf(row.attributeValues)]));
    return offers.flatMap((offer) => {
      const revisionId = revisionOf.get(offer.productId);
      const values = revisionId === undefined ? undefined : valuesById.get(revisionId);
      if (values === undefined || values === null) return [];
      return [
        {
          offerId: offer.id as Id<'Offer'>,
          productId: offer.productId as Id<'Product'>,
          sellerId: offer.sellerId as Id<'Seller'>,
          handling: handlingOf(offer.handling),
          attributeValues: values,
        },
      ];
    });
  }

  async reviewStates(
    market: MarketContext,
    asked: readonly { readonly productId: Id<'Product'>; readonly factsHash: string }[],
  ): Promise<readonly DietFactsReviewRow[]> {
    if (asked.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogProductDietReview.findMany({
      where: {
        marketId: market.marketId,
        productId: { in: [...new Set(asked.map((one) => one.productId))] },
        factsHash: { in: [...new Set(asked.map((one) => one.factsHash))] },
        status: { in: ['open', 'approved', 'rejected'] },
      },
      select: { productId: true, factsHash: true, status: true, decidedAt: true, id: true },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
    });
    return asked.map(({ productId, factsHash }) => {
      const mine = rows.filter((row) => row.productId === productId && row.factsHash === factsHash);
      const decided = mine.find((row) => row.status !== 'open');
      return {
        productId,
        factsHash,
        openRow: mine.some((row) => row.status === 'open'),
        latestDecision: decided === undefined ? null : (decided.status as DietReviewDecision),
      };
    });
  }

  async offeredAllergens(market: MarketContext): Promise<readonly string[]> {
    const definitions = await loadSearchDefinitions(this.prisma.tx(market), market.marketId, [
      FOOD_FACTS_FIELDS.contains,
    ]);
    const contains = definitions.get(FOOD_FACTS_FIELDS.contains);
    if (contains === undefined || contains.status !== 'active') return [];
    return ALLERGEN_CODES.filter((code) => contains.options.get(code)?.active === true);
  }
}
