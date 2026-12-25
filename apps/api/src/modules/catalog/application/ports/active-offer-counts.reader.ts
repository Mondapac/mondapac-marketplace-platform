import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** Counts the listed Offers of sellers, inside the caller's read-only unit. */
export interface ActiveOfferCountsReader {
  /** Only sellers with at least one listed Offer in this Market. The caller bounds the list. */
  read(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, number>>;
}

export const ACTIVE_OFFER_COUNTS_READER = Symbol('ACTIVE_OFFER_COUNTS_READER');
