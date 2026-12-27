import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * What the deleted Offers of a purged seller still hold (data design 10.1): the condition description and
 * the SKU the applicant typed, also in every row of the history. In the open unit.
 */
export interface SellerOfferTexts {
  /**
   * Marks the seller, deletes the history of its Offers and overwrites the texts of the Offers; answers
   * how many Offers. The rows of the Offers stay (Q-K2). The database refuses the mark, and so throws,
   * while the seller has anything but discarded drafts. Safe to repeat.
   */
  erase(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<number>;
}

export const SELLER_OFFER_TEXTS = Symbol('SELLER_OFFER_TEXTS');
