import type { CallContext, Id } from '@mondapac/shared-kernel';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { SellerDirectory } from '../application/ports/seller-directory';

/**
 * {@link SellerDirectory} on the sellers facade (`readAdminStoreNames`): for an admin with
 * `sellers.seller.view`, a seller not approved yet shows its file's store name, so a pilot seller
 * can be given the assistant before approval.
 */
export class SellersSellerDirectory implements SellerDirectory {
  constructor(private readonly sellers: SellersFacade) {}

  storeNames(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return readAdminStoreNames(this.sellers, context, sellerIds);
  }
}
