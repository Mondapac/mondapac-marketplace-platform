import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The approved or the submitted first revision of a seller, as the map places it. */
export interface SellerMapRevision {
  readonly sellerId: Id<'Seller'>;
  readonly status: 'approved' | 'pending';
  readonly operatingPostcode: string | null;
  readonly submittedAt: Temporal.Instant;
}

/**
 * The bulk reads of the seller map (ADR-0074 decision 6) on `sellers`' own tables: every seller of
 * the Market in one statement each, clear columns only. Each runs in the caller's unit.
 */
export interface SellerMapReader {
  /**
   * Every approved revision, and every pending one of kind `onboarding`, of the Market; with a
   * `postcode` only those that name it.
   */
  revisions(market: MarketContext, postcode?: string): Promise<readonly SellerMapRevision[]>;

  /** The sellers of the Market that carry this business activity. */
  sellersInActivity(
    market: MarketContext,
    activityId: Id<'BusinessActivity'>,
  ): Promise<ReadonlySet<Id<'Seller'>>>;

  /** The name (approved public, else the file's) and main activity; an unknown seller is absent. */
  names(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    ReadonlyMap<
      Id<'Seller'>,
      {
        readonly storeName: string | null;
        readonly mainActivityId: Id<'BusinessActivity'> | null;
      }
    >
  >;
}

export const SELLER_MAP_READER = Symbol('SELLER_MAP_READER');
