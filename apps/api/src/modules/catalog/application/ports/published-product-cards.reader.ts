import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PublishedProductCard } from '../../contracts/catalog.facade';

/**
 * The read behind `publishedProductCards`: per requested product of the Market that has a page on
 * the buyer site (published, not paused), what a link to it shows. Any other product is absent.
 * Runs in a read-only unit.
 */
export interface PublishedProductCardsReader {
  read(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    locales: { readonly requested: string; readonly fallback: string },
  ): Promise<ReadonlyMap<Id<'Product'>, PublishedProductCard>>;
}

export const PUBLISHED_PRODUCT_CARDS_READER = Symbol('PUBLISHED_PRODUCT_CARDS_READER');
