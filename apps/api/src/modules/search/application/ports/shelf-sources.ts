import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';

/** An (Offer, Variant) on special now, as pricing reports it. */
export interface ShelfSpecial {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly price: Money;
  readonly regularPrice: Money;
  readonly taxInclusive: boolean;
  readonly endsAt: Temporal.Instant;
}

/**
 * Where the shelves get their order from: ordering's best sellers (ids in rank order) and
 * pricing's specials in force. Advisory: every Offer is re-checked by {@link PublicVisibility}
 * before it is shown. `null` when the source refused or failed: the caller fails closed.
 */
export interface ShelfSources {
  bestSellingOfferIds(context: CallContext, limit: number): Promise<readonly Id<'Offer'>[] | null>;
  /** `offset` skips that many of pricing's newest-first candidates (paged shelf); default 0. */
  specials(
    context: CallContext,
    limit: number,
    offset?: number,
  ): Promise<readonly ShelfSpecial[] | null>;
  /** Ordering's Offers bought with `offerId`, most orders first (ids only), or null as above. */
  boughtTogetherOfferIds(
    context: CallContext,
    offerId: Id<'Offer'>,
    limit: number,
  ): Promise<readonly Id<'Offer'>[] | null>;
}

export const SHELF_SOURCES = Symbol('SHELF_SOURCES');
