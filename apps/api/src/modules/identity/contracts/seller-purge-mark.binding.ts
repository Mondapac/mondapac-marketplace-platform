import type { CallContext, Id } from '@mondapac/shared-kernel';

// How `sellers` lets identity ask whether the application of a seller was purged. identity imports no
// module and sellers imports identity, so sellers binds it at start. Restricted: only sellers' binding
// module imports this file (dependency-cruiser rule `seller-purge-mark-binding-is-for-sellers`);
// identity's index.ts does not export it.

export interface SellerPurgeMarkSource {
  /** Opens a unit of its own: ask before opening one. Throws when it cannot answer. */
  wasPurged(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean>;
}

export interface SellerPurgeMarkBinding {
  /** Until this is called every question throws: nothing is given to a seller on a guess. */
  bind(source: SellerPurgeMarkSource): void;
}

/** Nest token of the {@link SellerPurgeMarkBinding}. */
export const IDENTITY_SELLER_PURGE_MARK = Symbol('IDENTITY_SELLER_PURGE_MARK');
