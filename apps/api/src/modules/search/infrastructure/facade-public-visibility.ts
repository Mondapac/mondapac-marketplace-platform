import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_FACADE_BATCH, type CatalogFacade, type OfferSellUnits } from '../../catalog';
import type { SellersFacade } from '../../sellers';
import type { PublicVisibility } from '../application/ports/public-visibility';

/** Sellers' facade takes at most 100 ids per call. */
const SELLER_BATCH = 100;

const batchesOf = <T>(ids: readonly T[], size: number): T[][] => {
  const distinct = [...new Set(ids)];
  return Array.from({ length: Math.ceil(distinct.length / size) }, (_, part) =>
    distinct.slice(part * size, (part + 1) * size),
  );
};

/**
 * {@link PublicVisibility} over catalog's `offerSellUnits` (status published and listed) and
 * sellers' `sellingEligibility` (the may-sell contract). Both are advisory reads for a request
 * actor. Sellers has no separate "show publicly" read yet, so a seller who may sell is shown.
 * Asked in calls of at most what each facade takes ({@link MAX_FACADE_BATCH} Offers, 100 sellers):
 * a showcase re-checks more candidates than one call holds. Any refusal or failure, of one call
 * too, is `null`: the caller fails closed.
 */
export class FacadePublicVisibility implements PublicVisibility {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly sellers: SellersFacade,
  ) {}

  async visible(
    context: CallContext,
    offers: readonly { readonly offerId: Id<'Offer'>; readonly sellerId: Id<'Seller'> }[],
  ): Promise<ReadonlySet<Id<'Offer'>> | null> {
    if (offers.length === 0) return new Set();
    try {
      const [units, eligibility] = await Promise.all([
        Promise.all(
          batchesOf(
            offers.map((o) => o.offerId),
            MAX_FACADE_BATCH,
          ).map((batch) => this.catalog.offerSellUnits(context, batch)),
        ),
        Promise.all(
          batchesOf(
            offers.map((o) => o.sellerId),
            SELLER_BATCH,
          ).map((batch) => this.sellers.sellingEligibility(context, batch)),
        ),
      ]);
      const offerOf = new Map<Id<'Offer'>, OfferSellUnits>();
      for (const answer of units) {
        if (!answer.ok) return null;
        for (const [offerId, offer] of answer.value) offerOf.set(offerId, offer);
      }
      const maySell = new Set<Id<'Seller'>>();
      for (const answer of eligibility) {
        if (!answer.ok) return null;
        for (const [sellerId, { eligible }] of answer.value) if (eligible) maySell.add(sellerId);
      }
      const visible = new Set<Id<'Offer'>>();
      for (const { offerId, sellerId } of offers) {
        const offer = offerOf.get(offerId);
        if (
          offer !== undefined &&
          offer.status === 'published' &&
          offer.listed &&
          offer.sellerId === sellerId &&
          maySell.has(sellerId)
        ) {
          visible.add(offerId);
        }
      }
      return visible;
    } catch {
      return null;
    }
  }
}
