import type { CallContext, Id } from '@mondapac/shared-kernel';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { SellerNamesReader } from '../application/ports/seller-names.reader';

/**
 * {@link SellerNamesReader} on the sellers facade (catalog design 9.6): the public store name and,
 * for an admin, the file's store name of a seller that is not approved yet (BUG-043;
 * `readAdminStoreNames`). A refusal or a thrown error is an empty map: the review queue is still
 * usable without store names.
 */
export class SellersSellerNamesReader implements SellerNamesReader {
  constructor(private readonly sellers: SellersFacade) {}

  async storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    const names = new Map<Id<'Seller'>, string>();
    const requested = [...new Set(sellerIds)].slice(0, 100);
    if (requested.length === 0) return names;
    try {
      const answer = await readAdminStoreNames(this.sellers, context, requested);
      if (answer === 'unavailable') return names;
      for (const [sellerId, storeName] of answer) {
        if (typeof storeName === 'string') names.set(sellerId, storeName);
      }
    } catch {
      return new Map();
    }
    return names;
  }
}
