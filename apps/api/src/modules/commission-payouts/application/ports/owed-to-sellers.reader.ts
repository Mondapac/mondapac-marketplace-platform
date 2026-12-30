import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerBooks } from '../../domain/owed-to-sellers';

export const OWED_TO_SELLERS_READER = Symbol('commission-payouts.OwedToSellersReader');

export interface OwedToSellersReader {
  /**
   * Every seller of the Market with money that is not paid out, in one snapshot. It adds up the
   * whole seller ledger, so it needs a read-write unit of its own with a longer timeout.
   */
  books(
    market: MarketContext,
    currency: string,
    now: Temporal.Instant,
  ): Promise<readonly SellerBooks[]>;
}
