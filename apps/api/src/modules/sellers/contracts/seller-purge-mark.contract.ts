import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * Whether `sellers` purged the application of a seller that was never approved (design 8.4; seller
 * sign-up PR 0.6b). For the handlers of `sellers.seller-file-purged.v1` in catalog, pricing and certification: they
 * delete for good, so they ask for the lasting mark and never rely on the event alone. System actor
 * only; throws when it cannot answer, so the delivery is tried again. Not exposed over HTTP.
 */
export interface SellerPurgeMark {
  wasPurged(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean>;
}

export const SELLER_PURGE_MARK = Symbol('SELLER_PURGE_MARK');
