import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { BestSellingOffersQuery } from '../application/use-cases/best-selling-offers.use-case';
import type { BoughtTogetherQuery } from '../application/use-cases/bought-together.use-case';
import type { ProductsBoughtTogetherQuery } from '../application/use-cases/products-bought-together.use-case';
import type { SalesRankedOffersQuery } from '../application/use-cases/sales-ranked-offers.use-case';
import type { SalesRankedOffersSystemQuery } from '../application/use-cases/sales-ranked-offers-system.use-case';
import type { SellerPopularityQuery } from '../application/use-cases/seller-popularity.use-case';
import type { OrderingRankingFacade, SalesRankPeriod } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class OrderingRankingFacadeImplementation implements OrderingRankingFacade {
  constructor(
    private readonly bestSelling: BestSellingOffersQuery,
    private readonly boughtTogetherQuery: BoughtTogetherQuery,
    private readonly salesRanked: SalesRankedOffersQuery,
    private readonly salesRankedSystem: SalesRankedOffersSystemQuery,
    private readonly productsBoughtTogetherQuery: ProductsBoughtTogetherQuery,
    private readonly popularity: SellerPopularityQuery,
  ) {}

  bestSellingOffers(context: CallContext, request: { readonly limit: number }) {
    return this.bestSelling.execute(context, request);
  }

  boughtTogether(
    context: CallContext,
    request: { readonly offerId: Id<'Offer'>; readonly limit: number },
  ) {
    return this.boughtTogetherQuery.execute(context, request);
  }

  productsBoughtTogether(
    context: CallContext,
    request: { readonly productId: Id<'Product'>; readonly limit: number },
  ) {
    return this.productsBoughtTogetherQuery.execute(context, request);
  }

  sellerPopularity(context: CallContext, request: { readonly sellerIds: readonly Id<'Seller'>[] }) {
    return this.popularity.execute(context, request);
  }

  salesRankedOffers(
    context: CallContext,
    request: {
      readonly period: SalesRankPeriod;
      readonly afterRank: number;
      readonly limit: number;
    },
  ) {
    // The one decision of the facade: which of the pair (the anonymous rule never admits the system
    // actor; search's showcase health job runs as it). The gate still checks the rule.
    const useCase = context.actor.kind === 'system' ? this.salesRankedSystem : this.salesRanked;
    return useCase.execute(context, request);
  }
}
