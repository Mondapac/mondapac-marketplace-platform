import type { SellersFacade } from '../../sellers';
import type { StoreSearch } from '../application/ports/member-directory';

/** {@link StoreSearch} on the sellers facade. */
export class SellersStoreSearch implements StoreSearch {
  constructor(private readonly sellers: Pick<SellersFacade, 'searchStoreNames'>) {}

  async search(...[context, term]: Parameters<StoreSearch['search']>) {
    const answer = await this.sellers.searchStoreNames(context, term).catch(() => null);
    return answer === null || !answer.ok
      ? 'unavailable'
      : { ids: answer.value.sellerIds, capped: answer.value.capped };
  }
}
