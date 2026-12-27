import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ActiveHold, BlockedSeller, SellerMoney } from '../../domain/held-money';

export const HELD_MONEY_READER = Symbol('COMMISSION_PAYOUTS_HELD_MONEY_READER');

/**
 * What the admin Held money list reads of one Market. Read only; every method runs inside the
 * caller's read-only unit and reads in chunks, whatever the number of ids.
 */
export interface HeldMoneyReader {
  /** The active holds of any reason and origin, the oldest first, at most `limit`. */
  activeHolds(market: MarketContext, limit: number): Promise<readonly ActiveHold[]>;

  /** The sellers the last run did not pay for a reason this list shows, at most `limit`. */
  blockedSellers(market: MarketContext, limit: number): Promise<readonly BlockedSeller[]>;

  /** What each seller's orders are worth that are in no payout, and what the seller owes. */
  sellerMoney(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    currency: string,
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerMoney>>;

  /** What these seller orders are worth when they are in no payout; one without money is absent. */
  orderMoney(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    currency: string,
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, bigint>>;

  /** The seller orders of one order that have a ledger entry. */
  sellerOrdersOf(market: MarketContext, orderId: Id<'Order'>): Promise<ReadonlySet<string>>;
}
