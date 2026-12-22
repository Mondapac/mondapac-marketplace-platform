import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerPopularityRow, SellerPopularityTier } from '../../domain/seller-popularity';
import type { SalesOrder, SalesRankPeriod, SalesRankRow } from '../../domain/offer-sales-ranks';

/** Where the last page of paid orders ended: the keyset `(confirmed_at, id)`. */
export interface PaidOrderCursor {
  readonly confirmedAt: Temporal.Instant;
  readonly orderId: string;
}

/** One page of paid orders, oldest first, with the cursor after its last order (null: no more). */
export interface PaidOrderPage {
  readonly orders: readonly SalesOrder[];
  readonly next: PaidOrderCursor | null;
}

/** One page of a period's ranking: Offer ids in rank order. */
export interface RankedOfferPage {
  readonly offerIds: readonly Id<'Offer'>[];
  /** The last rank of this page when more follow; null at the end. */
  readonly nextAfterRank: number | null;
}

/**
 * The store behind the sales ranking (showcases phase 1). Every method runs in the caller's unit
 * through the Market-scoped client; the `replace…` methods need a read-write unit, the others a
 * read-only one.
 */
export interface OfferSalesRankStore {
  /**
   * Orders of the Market confirmed from `since` to `until`, both inclusive, after `after` (null:
   * from the start) in `(confirmed_at, id)` order, at most `take`; each with its buyer account, its
   * confirmation time and the lines of its seller orders that are not cancelled (with their seller).
   */
  paidOrders(
    market: MarketContext,
    window: { readonly since: Temporal.Instant; readonly until: Temporal.Instant },
    after: PaidOrderCursor | null,
    take: number,
  ): Promise<PaidOrderPage>;

  /**
   * Replaces all of the Market's ranks with `rows`, stamped `computedAt`: delete and insert in the
   * caller's one unit, so a reader sees the old ranking or the new one. Returns the rows stored.
   * The scheduler's advisory lock lets one run per job and Market at a time.
   */
  replaceRanks(
    market: MarketContext,
    rows: readonly SalesRankRow[],
    computedAt: Temporal.Instant,
  ): Promise<number>;

  /**
   * Replaces all of the Market's store popularity tiers with `rows`, stamped `computedAt`; run in the
   * same unit as {@link replaceRanks}. Returns the rows stored.
   */
  replaceSellerTiers(
    market: MarketContext,
    rows: readonly SellerPopularityRow[],
    computedAt: Temporal.Instant,
  ): Promise<number>;

  /** The tier of each of these sellers; one without a tier is absent. */
  sellerTiers(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerPopularityTier>>;

  /** The period's Offers after rank `afterRank` (0: from the top), at most `limit`. */
  rankedOffers(
    market: MarketContext,
    period: SalesRankPeriod,
    afterRank: number,
    limit: number,
  ): Promise<RankedOfferPage>;
}

export const OFFER_SALES_RANK_STORE = Symbol('OFFER_SALES_RANK_STORE');

/**
 * Who is not an outside buyer (identity's answer, through a facade): customer accounts tied to a
 * seller's team (`sellerId`) or to the platform's staff (null).
 */
export interface StaffTiesReader {
  /** Throws when identity refuses or fails: the rebuild must not run without the exclusions. */
  tiedAccounts(
    context: CallContext,
  ): Promise<readonly { readonly accountId: string; readonly sellerId: string | null }[]>;
}

export const STAFF_TIES_READER = Symbol('STAFF_TIES_READER');
