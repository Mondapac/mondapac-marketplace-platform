import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

export const MONEY_TO_SELLERS_READER = Symbol('commission-payouts.MoneyToSellersReader');

export interface PayoutSum {
  /** The transfers, minor units. */
  readonly amount: bigint;
  readonly payouts: number;
}

/** The totals behind the admin dashboard's "Money to sellers" (dashboard plan PR 3). */
export interface MoneyToSellersReader {
  /** The payouts of the Payouts list's `sending` view. */
  onItsWay(market: MarketContext, currency: string): Promise<PayoutSum>;
  /** The payouts that became `paid` at or after `since`. */
  paidSince(market: MarketContext, currency: string, since: Temporal.Instant): Promise<PayoutSum>;
  /** The earliest payout slot of any seller at or after `now`; null when none is worked out. */
  nextSlot(market: MarketContext, now: Temporal.Instant): Promise<Temporal.Instant | null>;
  /** The sellers with a slot in `[from, to)`. */
  sellersWithSlot(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<number>;
}
