import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderingRankingFacade } from '../../ordering';
import type { ShowcaseRankWindow } from '../../storefront';
import type { SalesRankPage, SalesRanks } from '../application/ports/showcase-sources';

/**
 * {@link SalesRanks} over ordering's `salesRankedOffers` and `productsBoughtTogether` (rule
 * `anonymous`, ids only), with the request's context unchanged. Any refusal or failure is `null`: the caller fails closed.
 */
export class FacadeSalesRanks implements SalesRanks {
  constructor(private readonly ordering: OrderingRankingFacade) {}

  async page(
    context: CallContext,
    period: ShowcaseRankWindow,
    afterRank: number,
    limit: number,
  ): Promise<SalesRankPage | null> {
    try {
      const result = await this.ordering.salesRankedOffers(context, { period, afterRank, limit });
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }

  async boughtTogether(
    context: CallContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[] | null> {
    try {
      const result = await this.ordering.productsBoughtTogether(context, { productId, limit });
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }
}
