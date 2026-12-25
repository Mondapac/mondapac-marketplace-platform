import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { OfferHit } from '../../domain/offer-document';

/** Documents of these sellers (null: any) with one of these products or categories (null: any). */
export interface CandidateScope {
  readonly sellerIds: readonly Id<'Seller'>[] | null;
  readonly productIds: readonly Id<'Product'>[] | null;
  readonly categoryIds: readonly Id<'Category'>[] | null;
}

/**
 * The documents that may have something for less now (the Offers page, marketing plan PR 2.6): the
 * named Offers and the ones in any of the scopes, newest listed first (then Offer id), at most
 * `limit`. The module's own read model, in the caller's read-only unit, this Market only.
 */
export interface OfferCandidatesReader {
  candidates(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
    scopes: readonly CandidateScope[],
    limit: number,
  ): Promise<readonly OfferHit[]>;
}

export const OFFER_CANDIDATES_READER = Symbol('OFFER_CANDIDATES_READER');
