import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BreakdownEntry } from '../../domain/payout-breakdown';

export const PAYOUT_ORDER_READER = Symbol('COMMISSION_PAYOUTS_PAYOUT_ORDER_READER');

/** The ledger rows behind the seller orders of one payout, inside the caller's read-only unit. */
export interface PayoutOrderReader {
  /**
   * Every row in `currency` of these seller orders of the seller, in chunks and in no order. All
   * rows of one seller order are in one chunk, so a caller can work a chunk out and drop it: a
   * payout can hold tens of thousands of orders.
   */
  entriesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): AsyncIterable<readonly BreakdownEntry[]>;
}
