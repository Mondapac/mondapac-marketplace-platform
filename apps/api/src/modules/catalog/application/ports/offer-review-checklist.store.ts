import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One review checklist item an admin ticked when approving a seller's first Offer. */
export interface OfferChecklistTick {
  readonly itemId: Id<'ActivityChecklistItem'>;
  readonly activityId: Id<'BusinessActivity'>;
  readonly tickedBy: Id<'Account'>;
  readonly tickedAt: Temporal.Instant;
}

/**
 * The review checklist ticks of a seller's first Offer (business activities v2, phase 5; ADR-0040
 * decision 4), in the caller's unit, every statement scoped by `market_id`. A separate port from
 * the Offer repository: only the approval and its read use it.
 */
export interface OfferReviewChecklistStore {
  /**
   * Whether the seller has any Offer, other than `exceptOfferId`, that was ever published (its
   * `first_published_at` is set and it is not deleted). False means the Offer under review is the
   * seller's first, which needs the checklist.
   */
  sellerHasPublishedOffer(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    exceptOfferId: Id<'Offer'>,
  ): Promise<boolean>;

  /** Records the ticks of one approval; a tick already stored for the Offer and item is kept. */
  recordTicks(
    market: MarketContext,
    input: {
      readonly offerId: Id<'Offer'>;
      readonly sellerId: Id<'Seller'>;
      readonly ticks: readonly {
        readonly itemId: Id<'ActivityChecklistItem'>;
        readonly activityId: Id<'BusinessActivity'>;
      }[];
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<void>;

  /** The ticks stored for an Offer, in no particular order. */
  ticksOf(market: MarketContext, offerId: Id<'Offer'>): Promise<readonly OfferChecklistTick[]>;
}

export const OFFER_REVIEW_CHECKLIST_STORE = Symbol('OFFER_REVIEW_CHECKLIST_STORE');
