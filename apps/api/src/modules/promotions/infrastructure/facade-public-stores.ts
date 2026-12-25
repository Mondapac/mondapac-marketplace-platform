import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { PublicStore, PublicStores } from '../application/ports/public-stores';

/** The most sellers one read of the sellers facade takes. */
const MAX_SELLERS = 100;

/** {@link PublicStores} on the sellers facade's public store cards (rule `anonymous`). */
export class FacadePublicStores implements PublicStores {
  constructor(private readonly sellers: SellersFacade) {}

  async storesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, PublicStore>> {
    if (sellerIds.length === 0) return new Map();
    try {
      const read = await this.sellers.publishedStoreCards(context, sellerIds.slice(0, MAX_SELLERS));
      return read.ok ? read.value : new Map();
    } catch {
      return new Map();
    }
  }
}
