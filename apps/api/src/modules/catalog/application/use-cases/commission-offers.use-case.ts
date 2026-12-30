import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CommissionOffersPage } from '../../contracts/catalog-commission.facade';
import type { CategoryPathsReader } from '../ports/category-paths.reader';
import type { CommissionOffersReader } from '../ports/commission-offers.reader';

/** Offers per page. */
export const COMMISSION_OFFERS_PAGE_SIZE = 200;

export interface CommissionOffersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly commissionOffersReader: CommissionOffersReader;
  readonly categoryPaths: CategoryPathsReader;
}

/**
 * `commissionOffers`: every Offer that is not deleted with the categories it counts in, a page at a time,
 * so commission-payouts sees when a product or a category moved (ADR-0077). Rule `system`: a job reads it.
 * The paths are the ones `offerCategoryPaths` answers.
 */
export class CommissionOffersQuery extends UseCase<
  { readonly after: Id<'Offer'> | null },
  CommissionOffersPage,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.commission-offers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionOffersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    { market }: CallContext,
    { after }: { readonly after: Id<'Offer'> | null },
  ): Promise<Result<CommissionOffersPage, never>> {
    return this.deps.unitOfWork.run<CommissionOffersPage, never>(
      market,
      async () => {
        const rows = await this.deps.commissionOffersReader.page(
          market,
          after,
          COMMISSION_OFFERS_PAGE_SIZE,
        );
        const paths = await this.deps.categoryPaths.livePathsMany(
          market,
          rows.map(({ categoryId }) => (categoryId === null ? [] : [categoryId])),
        );
        return ok({
          offers: rows.map((row, index) => ({
            ...{ offerId: row.offerId, productId: row.productId, sellerId: row.sellerId },
            ...{ categorySince: row.categorySince, chosenBySeller: row.chosenBySeller },
            path: [...(paths[index]![0] ?? [])].reverse(),
          })),
          next: rows.length < COMMISSION_OFFERS_PAGE_SIZE ? null : rows.at(-1)!.offerId,
        });
      },
      { readOnly: true },
    );
  }
}
