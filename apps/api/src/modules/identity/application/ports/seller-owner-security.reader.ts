import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** One owner of a seller: what the payout condition asks of the account, and never who it is. */
export interface SellerOwnerSecurity {
  readonly sellerId: Id<'Seller'>;
  /** An account of the seller population that is active and whose address is confirmed. */
  readonly usable: boolean;
  /** The account has an active second factor; one that waits for its first code does not count. */
  readonly secondFactorActive: boolean;
}

/** Reads the owners of many sellers, in the open unit. */
export interface SellerOwnerSecurityReader {
  /**
   * Every owner of these sellers: an active membership whose account holds the system role of the
   * seller scope, whatever the state of the account. A seller without an owner has no entry.
   */
  ownersOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly SellerOwnerSecurity[]>;
}

export const SELLER_OWNER_SECURITY_READER = Symbol('SELLER_OWNER_SECURITY_READER');
