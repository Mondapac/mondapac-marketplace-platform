import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ActiveOfferCountsQuery } from '../application/use-cases/active-offer-counts.use-case';
import type { CatalogSellerOffersFacade } from '../contracts/catalog-seller-offers.facade';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class CatalogSellerOffersFacadeImplementation implements CatalogSellerOffersFacade {
  constructor(private readonly counts: ActiveOfferCountsQuery) {}

  activeOfferCounts(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.counts.execute(context, { sellerIds });
  }
}
