import type { CallContext, Id } from '@mondapac/shared-kernel';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { SellerNames } from '../application/ports/seller-names';

/**
 * {@link SellerNames} on the sellers facade (`readAdminStoreNames`, `searchStoreNames`): for an
 * admin, a seller not approved yet shows its file's store name (BUG-043).
 */
export class SellersSellerNames implements SellerNames {
  constructor(private readonly sellers: SellersFacade) {}

  storeNames(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    // An admin also sees the file's store name of a seller that is not approved yet (BUG-043).
    return readAdminStoreNames(this.sellers, context, sellerIds);
  }

  async storesMatching(context: CallContext, term: string) {
    const answer = await this.sellers.searchStoreNames(context, term);
    // The term is never part of the error.
    if (!answer.ok) throw new Error(`sellers.searchStoreNames: ${answer.error.code}`);
    return answer.value;
  }
}
