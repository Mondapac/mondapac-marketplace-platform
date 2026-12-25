import type { CallContext, Id } from '@mondapac/shared-kernel';

/** What a buyer may be told about the shop a coupon is good at. */
export interface PublicStore {
  readonly name: string;
  readonly slug: string;
}

/**
 * The stores the public can see now, of the given sellers (at most 100). One that is not selling, and
 * every one when they cannot be read, is absent. Called outside any unit.
 */
export interface PublicStores {
  storesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, PublicStore>>;
}

export const PUBLIC_STORES = Symbol('PROMOTIONS_PUBLIC_STORES');
