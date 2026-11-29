import type { CallContext, Id } from '@mondapac/shared-kernel';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { SellerNames } from '../application/ports/seller-names';
import type { StoreNameSearch } from '../application/ports/store-name-search';

/**
 * {@link SellerNames} and {@link StoreNameSearch} on the sellers facade: the public store name of
 * the approved revision (for an admin, the file's store name of a seller not approved yet), and the sellers whose name matches a list's search.
 */
export class SellersSellerNames implements SellerNames, StoreNameSearch {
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
