import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BreakdownEntry } from '../../domain/payout-breakdown';

export const PAYOUT_ORDER_READER = Symbol('COMMISSION_PAYOUTS_PAYOUT_ORDER_READER');

/** The ledger rows behind the seller orders of one payout, inside the caller's read-only unit. */
export interface PayoutOrderReader {
  /**
   * Every row in `currency` of these seller orders of the seller, in no order. Any number of ids:
   * a payout can hold more than one query takes.
   */
  entriesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly BreakdownEntry[]>;
}
