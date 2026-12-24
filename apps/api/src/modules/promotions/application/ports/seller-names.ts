import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The store names an admin sees for sellers; `unavailable` when they cannot be read now. */
export interface SellerNames {
  storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable'>;
}

export const SELLER_NAMES = Symbol('PROMOTIONS_SELLER_NAMES');
