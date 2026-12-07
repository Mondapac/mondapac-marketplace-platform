import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The sellers of the Market as memberships shows them (sellers facade, `readAdminStoreNames`): the
 * store name of each id, null for an id the Market does not know. `'unavailable'` when sellers
 * cannot answer; the caller decides how to degrade. Called before a unit, never inside one.
 */
export interface SellerDirectory {
  storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable'>;
}

export const SELLER_DIRECTORY = Symbol('SELLER_DIRECTORY');
