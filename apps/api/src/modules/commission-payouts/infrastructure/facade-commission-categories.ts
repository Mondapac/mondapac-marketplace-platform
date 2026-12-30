import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_FACADE_BATCH, type CatalogCommissionFacade } from '../../catalog';
import type { CommissionCategories } from '../application/ports/commission-categories';
import type { CategoryPath } from '../domain/category-difference';

/** {@link CommissionCategories} over `catalog`'s facade; a refusal is an error, never "no category". */
export class FacadeCommissionCategories implements CommissionCategories {
  constructor(private readonly catalog: CatalogCommissionFacade) {}

  async pathsOf(context: CallContext, offerIds: readonly Id<'Offer'>[]) {
    const paths = new Map<Id<'Offer'>, CategoryPath>();
    for (let i = 0; i < offerIds.length; i += MAX_FACADE_BATCH) {
      const batch = offerIds.slice(i, i + MAX_FACADE_BATCH);
      const answer = await this.catalog.offerCategoryPaths(context, batch);
      if (!answer.ok) throw new Error(`commission-payouts.categories: ${answer.error.code}`);
      for (const [offerId, path] of answer.value) paths.set(offerId, path);
    }
    return paths;
  }

  async all(context: CallContext) {
    const answer = await this.catalog.commissionCategories(context);
    if (!answer.ok) throw new Error(`commission-payouts.categories: ${answer.error.code}`);
    return answer.value;
  }

  async offersAfter(context: CallContext, after: Id<'Offer'> | null) {
    const answer = await this.catalog.commissionOffers(context, after);
    if (!answer.ok) throw new Error(`commission-payouts.categories: ${answer.error.code}`);
    return answer.value;
  }
}
