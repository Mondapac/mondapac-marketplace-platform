import type { CallContext, Id } from '@mondapac/shared-kernel';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { SellerNames } from '../application/ports/seller-names';

/** {@link SellerNames} on the sellers facade: a seller not approved yet shows its file's name. */
export class FacadeSellerNames implements SellerNames {
  constructor(private readonly sellers: SellersFacade) {}

  storeNames(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return readAdminStoreNames(this.sellers, context, sellerIds);
  }
}
