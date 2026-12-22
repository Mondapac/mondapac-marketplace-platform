import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { LiveShowcase, ShowcaseHealthReport, ShowcaseRankWindow } from '../../../storefront';
import type { OfferHit } from '../../domain/offer-document';

/**
 * The live showcases among the asked ids (storefront's facade, rule `anonymous`), in the order
 * asked; a showcase that is not live is simply absent. With the buyer's `language`, each carries
 * the Reviewed translations of its own texts. `null` when storefront refused or failed: the caller
 * fails closed (`search.unavailable`).
 */
export interface ShowcaseDefinitions {
  live(
    context: CallContext,
    ids: readonly Id<'StorefrontShowcase'>[],
    language?: string | null,
  ): Promise<readonly LiveShowcase[] | null>;

  /** Every live showcase of the Market (the health check; storefront's rule `system`). */
  allLive(context: CallContext): Promise<readonly LiveShowcase[] | null>;

  /** Replaces the Market's health rows (storefront's rule `system`); the rows kept, or null. */
  recordHealth(
    context: CallContext,
    reports: readonly ShowcaseHealthReport[],
  ): Promise<number | null>;
}

export const SHOWCASE_DEFINITIONS = Symbol('SHOWCASE_DEFINITIONS');

/** One page of a period's sales ranking: Offer ids best first, and where the next page starts. */
export interface SalesRankPage {
  readonly offerIds: readonly Id<'Offer'>[];
  readonly nextAfterRank: number | null;
}

/**
 * Ordering's sales ranks (`offer_sales_ranks`, rebuilt every 15 minutes; ids only, no count).
 * `null` when ordering refused or failed: the caller fails closed.
 */
export interface SalesRanks {
  page(
    context: CallContext,
    period: ShowcaseRankWindow,
    afterRank: number,
    limit: number,
  ): Promise<SalesRankPage | null>;

  /**
   * Ordering's products bought with `productId` (`ordering.product_pairs`, nightly; at least three
   * distinct buyers, staff-tied accounts and cancelled seller orders left out), most buyers first,
   * at most `limit` (1 to 24); ids only, never a count. Advisory: the caller re-checks every
   * product. Empty for an unknown product or one without pairs; `null` when ordering refused or
   * failed (the caller fails closed).
   */
  boughtTogether(
    context: CallContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[] | null>;
}

export const SALES_RANKS = Symbol('SALES_RANKS');

/** A product's star totals as search keeps them (`search.product_ratings`). */
export interface ShowcaseRating {
  readonly count: number;
  readonly sum: number;
}

/**
 * The extra reads of search's own read model a showcase needs. Runs in the caller's read-only
 * unit; documents of this Market only; `rank` is 0.
 */
export interface ShowcaseDocumentsReader {
  /** Newest listed first (ties by Offer id), in any of `categoryIds` when set, at most `limit`. */
  newest(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[] | null,
    limit: number,
  ): Promise<readonly OfferHit[]>;
  /** When each indexed Offer was first listed (epoch milliseconds); absent ones are left out. */
  listedAt(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, number>>;
  /**
   * The products with stored star totals, best Bayesian average first (ties by more ratings, then
   * product id), at most `limit`. Empty while reviews are off (the sync empties the copy).
   */
  topRatedProductIds(market: MarketContext, limit: number): Promise<readonly Id<'Product'>[]>;
  /** The stored star totals of these products; absent ones have none. */
  ratings(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, ShowcaseRating>>;
}

export const SHOWCASE_DOCUMENTS_READER = Symbol('SHOWCASE_DOCUMENTS_READER');
