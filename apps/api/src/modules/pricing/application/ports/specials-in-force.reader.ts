import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * The candidates of the specials shelf: the (Offer, Variant) of each special record of the
 * Market in force at `now` (accepted, approved or withdrawn after `now`; started; not ended) on
 * a series that is not retired, newest effective start first, then record id, at most `limit`, after skipping the first `offset` (default 0).
 * The caller confirms each one against the series (the special must be below the regular price
 * in force). Runs in the caller's read-only unit.
 */
export interface SpecialsInForceReader {
  candidates(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
    offset?: number,
  ): Promise<readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[]>;

  /**
   * One page of the special records in force at `now` (as {@link candidates}), by record id after
   * `after` (null: from the start), at most `limit` records: the Offers of those whose amount is
   * below their series' regular price in force. `next` is the last record read when more may
   * follow, null at the end.
   */
  onSpecial(
    market: MarketContext,
    now: Temporal.Instant,
    after: string | null,
    limit: number,
  ): Promise<{ readonly offerIds: readonly Id<'Offer'>[]; readonly next: string | null }>;
}

export const SPECIALS_IN_FORCE_READER = Symbol('SPECIALS_IN_FORCE_READER');
