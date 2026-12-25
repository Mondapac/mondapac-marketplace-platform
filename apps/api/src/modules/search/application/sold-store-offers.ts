import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { DirectoryStoreOffer } from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';

/** A store's offer with the products of it the store sells now (empty: it is for any product). */
export interface SoldStoreOffer<T extends DirectoryStoreOffer = DirectoryStoreOffer> {
  readonly offer: T;
  readonly products: readonly Id<'Product'>[];
}

/**
 * The offers whose store sells what they are for now: one of the named products, or every one for a
 * bundle. A store is never shown with an offer nobody can use. Runs in the caller's unit.
 */
export async function soldStoreOffers<T extends DirectoryStoreOffer>(
  documents: StoreDocumentRepository,
  market: MarketContext,
  offers: readonly T[],
): Promise<readonly SoldStoreOffer<T>[]> {
  const aimed = offers.filter((offer) => offer.productIds.length > 0);
  const sold = await documents.productsOfSellers(
    market,
    [...new Set(aimed.map((offer) => offer.sellerId))],
    [...new Set(aimed.flatMap((offer) => offer.productIds))],
  );
  return offers.flatMap((offer): SoldStoreOffer<T>[] => {
    if (offer.productIds.length === 0) return [{ offer, products: [] }];
    const own = sold.get(offer.sellerId);
    const products = offer.productIds.filter((productId) => own?.has(productId) === true);
    const usable = offer.needsEveryProduct
      ? products.length === offer.productIds.length
      : products.length > 0;
    return usable ? [{ offer, products }] : [];
  });
}
