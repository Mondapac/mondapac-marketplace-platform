import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BusinessMatch } from '../../contracts/sellers-business-match.facade';

/** Compares the identifiers of two approved business files by their keyed index, in a unit. */
export interface BusinessMatchReader {
  compare(market: MarketContext, first: Id<'Seller'>, second: Id<'Seller'>): Promise<BusinessMatch>;
}

export const BUSINESS_MATCH_READER = Symbol('BUSINESS_MATCH_READER');
