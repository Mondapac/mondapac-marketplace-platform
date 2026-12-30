import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { parseOfferIds, type OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type { CategoryPathsReader } from '../ports/category-paths.reader';
import type { OfferPrimaryCategoriesReader } from '../ports/offer-primary-categories.reader';

export interface OfferCategoryPathsInput {
  readonly offerIds: readonly string[];
}

export interface OfferCategoryPathsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly primaryCategoriesReader: OfferPrimaryCategoriesReader;
  readonly categoryPaths: CategoryPathsReader;
}

type Paths = ReadonlyMap<Id<'Offer'>, readonly Id<'Category'>[]>;

/**
 * `offerCategoryPaths`: the primary platform category of each Offer's published product and every
 * category above it, for the commission difference of a category (ADR-0077). Rule `anonymous`: a buyer's
 * checkout and a seller's estimate ask, inside the server only. It also answers for Offers that are not on sale and
 * names hidden categories by id, so another caller needs its own security review. The paths are those of the claim rules ({@link CategoryPathsReader}),
 * nearest first; one that cannot be built fails the call. An Offer without a published primary category
 * is absent. One read-only unit.
 */
export class OfferCategoryPathsQuery extends UseCase<
  OfferCategoryPathsInput,
  Paths,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.offer-category-paths',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OfferCategoryPathsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OfferCategoryPathsInput,
  ): Promise<Result<Paths, OfferSellUnitsFailure>> {
    const ids = parseOfferIds(input.offerIds);
    if (!ids.ok) return ids;
    if (ids.value.size === 0) return ok(new Map());
    const { market } = context;
    return this.deps.unitOfWork.run<Paths, OfferSellUnitsFailure>(
      market,
      async () => {
        const primary = [...(await this.deps.primaryCategoriesReader.read(market, [...ids.value]))];
        const paths = await this.deps.categoryPaths.livePathsMany(
          market,
          primary.map(([, categoryId]) => [categoryId]),
        );
        return ok(
          new Map(
            primary.map(([offerId], index) => [offerId, [...(paths[index]![0] ?? [])].reverse()]),
          ),
        );
      },
      { readOnly: true },
    );
  }
}
