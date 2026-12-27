import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerOfferTexts } from '../application/ports/seller-offer-texts';

/** The SKU of an Offer whose own was erased. SKUs are unique among Offers that are not deleted only. */
const ERASED_SKU = 'erased';

/** {@link SellerOfferTexts} on `catalog.offers`, `offer_history` and the mark `purged_sellers`. */
export class PrismaSellerOfferTexts implements SellerOfferTexts {
  constructor(private readonly prisma: PrismaService) {}

  async erase(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    // Without the mark the database refuses the delete below.
    await tx.catalogPurgedSeller.createMany({
      data: [
        {
          sellerId,
          marketId,
          tenantId,
          purgedAt: new Date(mark.at.epochMilliseconds),
          causeEventId: mark.causeEventId,
        },
      ],
      skipDuplicates: true,
    });
    await tx.catalogOfferHistory.deleteMany({
      where: { marketId, offer: { is: { marketId, sellerId } } },
    });
    const offers = await tx.catalogOffer.updateMany({
      where: { marketId, sellerId },
      data: { description: {}, sellerSku: ERASED_SKU },
    });
    return offers.count;
  }
}
