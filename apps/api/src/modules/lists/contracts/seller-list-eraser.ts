import type { Id, MarketContext } from '@mondapac/shared-kernel';

/**
 * Deletes what the people of one seller kept in their lists: saved filters, whose names they typed, and
 * column choices. For the purge of an abandoned seller application only (sellers design 8.4). In the open
 * unit of the caller.
 */
export interface SellerListEraser {
  /**
   * The rows of the store and, for the account-scoped lists that name no store, those of `accountIds`.
   * Answers how many rows. Safe to repeat.
   */
  eraseSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    accountIds: readonly Id<'Account'>[],
  ): Promise<number>;
}

export const SELLER_LIST_ERASER = Symbol('LISTS_SELLER_LIST_ERASER');
