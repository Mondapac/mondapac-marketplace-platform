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
 * a showcase re-checks more candidates than one call holds. The calls to one facade go one after
 * another. A refusal or a throw, of one call too, is `null`: the caller fails closed. (For a
 * request actor sellers answers its own failed read with "may not sell", so those are left out.)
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
      const [units, eligible] = await Promise.all([
        this.sellUnitsOf(
          context,
          offers.map((o) => o.offerId),
        ),
        this.eligibleOf(
          context,
          offers.map((o) => o.sellerId),
        ),
      ]);
      if (units === null || eligible === null) return null;
      const visible = new Set<Id<'Offer'>>();
      for (const { offerId, sellerId } of offers) {
        const offer = units.get(offerId);
        if (
          offer !== undefined &&
          offer.status === 'published' &&
          offer.listed &&
          offer.sellerId === sellerId &&
          eligible.has(sellerId)
        ) {
          visible.add(offerId);
        }
      }
      return visible;
    } catch {
      return null;
    }
  }

  private async sellUnitsOf(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferSellUnits> | null> {
    const all = new Map<Id<'Offer'>, OfferSellUnits>();
    for (const batch of batchesOf(offerIds, MAX_FACADE_BATCH)) {
      const answer = await this.catalog.offerSellUnits(context, batch);
      if (!answer.ok) return null;
      for (const [offerId, offer] of answer.value) all.set(offerId, offer);
    }
    return all;
  }

  private async eligibleOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>> | null> {
    const yes = new Set<Id<'Seller'>>();
    for (const batch of batchesOf(sellerIds, SELLER_BATCH)) {
      const answer = await this.sellers.sellingEligibility(context, batch);
      if (!answer.ok) return null;
      for (const [sellerId, { eligible }] of answer.value) if (eligible) yes.add(sellerId);
    }
    return yes;
  }
}
