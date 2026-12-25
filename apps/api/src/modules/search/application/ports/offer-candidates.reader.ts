import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** Documents of these sellers (null: any) with one of these products or categories (null: any). */
export interface CandidateScope {
  readonly sellerIds: readonly Id<'Seller'>[] | null;
  readonly productIds: readonly Id<'Product'>[] | null;
  readonly categoryIds: readonly Id<'Category'>[] | null;
}

/** A document that may have something for less now: enough to share a list between the sellers. */
export interface OfferCandidate {
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  /** When it was first listed (epoch milliseconds). */
  readonly listedAt: number;
}

/**
 * The documents that may have something for less now (the Offers page, marketing plan PR 2.6): the
 * named Offers and the ones in any of the scopes, of one seller or of all (null), newest listed
 * first (then Offer id), at most `limit`. The module's own read model, in the caller's read-only
 * unit, this Market only. Long lists of ids are asked in parts.
 */
export interface OfferCandidatesReader {
  candidates(
    market: MarketContext,
    wanted: {
      readonly offerIds: readonly Id<'Offer'>[];
      readonly scopes: readonly CandidateScope[];
      readonly sellerId: Id<'Seller'> | null;
    },
    limit: number,
  ): Promise<readonly OfferCandidate[]>;
}

export const OFFER_CANDIDATES_READER = Symbol('OFFER_CANDIDATES_READER');
