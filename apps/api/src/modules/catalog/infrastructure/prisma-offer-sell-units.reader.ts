import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OfferSellUnits,
  OfferSellUnitsMap,
  OfferStatus,
  SellUnit,
  SellUnitState,
} from '../contracts/catalog.facade';
import type { OfferSellUnitsReader } from '../application/ports/offer-sell-units.reader';

/**
 * {@link OfferSellUnitsReader} (data design 6.1, query A1): the Offers by `(market_id, id)`, then
 * the non-retired variants of their products. Two statements, no join. A deleted Offer is present
 * with no sell units; an unknown id or an id of another Market is absent.
 */
export class PrismaOfferSellUnitsReader implements OfferSellUnitsReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(market: MarketContext, offerIds: readonly Id<'Offer'>[]): Promise<OfferSellUnitsMap> {
    const result = new Map<Id<'Offer'>, OfferSellUnits>();
    if (offerIds.length === 0) return result;
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.findMany({
      where: { marketId: market.marketId, id: { in: [...offerIds] } },
      select: {
        id: true,
        sellerId: true,
        productId: true,
        status: true,
        listed: true,
        firstPublishedAt: true,
      },
    });
    const productIds = [
      ...new Set(offers.filter((offer) => offer.status !== 'deleted').map((o) => o.productId)),
    ];
    const variants =
      productIds.length === 0
        ? []
        : await tx.catalogProductVariant.findMany({
            where: {
              marketId: market.marketId,
              productId: { in: productIds },
              state: { in: ['proposed', 'published'] },
            },
            select: { id: true, productId: true, state: true, publishedAt: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          });
    const offerIdsKept = offers.filter((o) => o.status !== 'deleted').map((o) => o.id);
    const unitRows =
      offerIdsKept.length === 0 || variants.length === 0
        ? []
        : await tx.catalogOfferSellUnit.findMany({
            where: { marketId: market.marketId, offerId: { in: offerIdsKept } },
            select: { offerId: true, variantId: true, variantSku: true, selling: true },
          });
    const unitOf = new Map(
      unitRows.map((row) => [`${row.offerId}:${row.variantId}`, row] as const),
    );
    for (const offer of offers) {
      const sellUnits: SellUnit[] = variants
        .filter((variant) => variant.productId === offer.productId)
        .map((variant) => {
          const row = unitOf.get(`${offer.id}:${variant.id}`);
          return {
            variantId: variant.id as Id<'Variant'>,
            state: variant.state as SellUnitState,
            selling: row?.selling ?? true,
            variantSku: row?.variantSku ?? null,
            publishedSince: laterOf(offer.firstPublishedAt, variant.publishedAt),
          };
        });
      result.set(offer.id as Id<'Offer'>, {
        sellerId: offer.sellerId as Id<'Seller'>,
        productId: offer.productId as Id<'Product'>,
        status: offer.status as OfferStatus,
        listed: offer.listed,
        sellUnits: offer.status === 'deleted' ? [] : sellUnits,
      });
    }
    return result;
  }
}

/** The later of the two publications; null while one of them has not happened. */
function laterOf(offer: Date | null, variant: Date | null): Temporal.Instant | null {
  if (offer === null || variant === null) return null;
  return Temporal.Instant.fromEpochMilliseconds(Math.max(offer.getTime(), variant.getTime()));
}
