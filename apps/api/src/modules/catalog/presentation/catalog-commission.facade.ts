import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CommissionCategoriesQuery } from '../application/use-cases/commission-categories.use-case';
import type { OfferCategoryPathsQuery } from '../application/use-cases/offer-category-paths.use-case';
import type { CatalogCommissionFacade } from '../contracts/catalog-commission.facade';

/** {@link CatalogCommissionFacade}: each method passes the caller's context unchanged to one use case. */
export class CatalogCommissionFacadeImplementation implements CatalogCommissionFacade {
  constructor(
    private readonly paths: OfferCategoryPathsQuery,
    private readonly categories: CommissionCategoriesQuery,
  ) {}

  offerCategoryPaths(context: CallContext, offerIds: readonly Id<'Offer'>[]) {
    return this.paths.execute(context, { offerIds });
  }

  commissionCategories(context: CallContext) {
    return this.categories.execute(context, {});
  }
}
