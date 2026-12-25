import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

export const MONEY_TO_SELLERS_READER = Symbol('commission-payouts.MoneyToSellersReader');

export interface PayoutSum {
  /** The transfers, minor units. */
  readonly amount: bigint;
  readonly payouts: number;
}

/** The sellers the run looks at next at one instant (`next_slot_at`), last evaluated at another. */
export interface SellerLooks {
  readonly at: Temporal.Instant;
  readonly evaluatedAt: Temporal.Instant | null;
  readonly sellers: number;
}

/** The totals behind the admin dashboard's "Money to sellers" (dashboard plan PR 3). */
export interface MoneyToSellersReader {
  /** The payouts of the Payouts list's `sending` view. */
  onItsWay(market: MarketContext, currency: string): Promise<PayoutSum>;
  /** The payouts that became `paid` at or after `since`. */
  paidSince(market: MarketContext, currency: string, since: Temporal.Instant): Promise<PayoutSum>;
  /**
   * When the run looks at sellers next, from `from` to `to` (both included), earliest first. Not
   * every such instant is a payout slot: `evaluatedAt` tells a retry apart.
   */
  looksBetween(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly SellerLooks[]>;
  /** The earliest such instant after `after`; null when there is none. */
  firstLookAfter(market: MarketContext, after: Temporal.Instant): Promise<Temporal.Instant | null>;
  /** The sellers the run looks at after `after` and before `before`. */
  sellersLookedAt(
    market: MarketContext,
    after: Temporal.Instant,
    before: Temporal.Instant,
  ): Promise<number>;
}
