import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CategoryMove, OfferCategory } from '../../domain/offer-category';

type MoveId = Id<'CategoryMove'>;

/** A change that no Offer waits for. */
export type LeftMove = Pick<CategoryMove, 'id' | 'beforeBps' | 'products'>;

/** What each Offer pays its commission by, and the changes sellers were told of. In the caller's open unit. */
export interface OfferCategoryRepository {
  /** Of these Offers the ones that are written down. */
  of(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferCategory>>;

  /** The Offers written down with an id after `after` and up to `upTo`; null: no limit. */
  between(
    market: MarketContext,
    after: Id<'Offer'> | null,
    upTo: Id<'Offer'> | null,
  ): Promise<readonly Id<'Offer'>[]>;

  /** Writes these Offers down, in the place of what was there. */
  replace(market: MarketContext, offers: readonly OfferCategory[]): Promise<void>;

  remove(market: MarketContext, offerIds: readonly Id<'Offer'>[]): Promise<void>;

  /** Forgets every Offer of the Market; answers how many there were. */
  clear(market: MarketContext): Promise<number>;

  addMove(market: MarketContext, move: CategoryMove): Promise<void>;

  /** The uncancelled changes that start after `after` and that no Offer waits for. */
  withoutOffers(market: MarketContext, after: Temporal.Instant): Promise<readonly LeftMove[]>;

  /** Cancels a change once, before its start. */
  cancelMove(
    market: MarketContext,
    id: MoveId,
    cancelled: NonNullable<CategoryMove['cancelled']>,
  ): Promise<void>;

  /** The changes, cancelled or not, that start after `after`, oldest first. */
  waitingMoves(market: MarketContext, after: Temporal.Instant): Promise<readonly CategoryMove[]>;
}

export const OFFER_CATEGORY_REPOSITORY = Symbol('OFFER_CATEGORY_REPOSITORY');
