import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerPriceDraftWork } from '../../contracts/pricing-seller-drafts.facade';

/** The prices of sellers that were never approved (seller sign-up PR 0.6b), in the open unit. */
export interface SellerDraftPrices {
  workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerPriceDraftWork>>;

  /**
   * Marks the seller as purged, which alone lets the database delete, and deletes its series with their
   * regular prices and first-price checks; answers how many series. The database refuses the mark for a
   * seller with a special price, a cost, or a price that was measured or held. The unit is `serializable`, like every retirement.
   */
  purge(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<number>;
}

export const SELLER_DRAFT_PRICES = Symbol('SELLER_DRAFT_PRICES');
