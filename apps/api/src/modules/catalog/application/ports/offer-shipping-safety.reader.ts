import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { OfferShippingSafety } from '../../contracts/catalog.facade';

export type { OfferShippingSafety };

/**
 * The read behind `offerShippingSafety`. An Offer that is unknown, of another Market, deleted, or
 * whose product has no published revision is absent. Never reads a draft. Runs in a read-only unit.
 */
export interface OfferShippingSafetyReader {
  read(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferShippingSafety>>;
}

export const OFFER_SHIPPING_SAFETY_READER = Symbol('OFFER_SHIPPING_SAFETY_READER');
