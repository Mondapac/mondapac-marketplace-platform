import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import { categoryIdOf, closedInput } from '../categories/category-admin-views';
import {
  viewFrom,
  type CategoryAllergenPresetDependencies,
  type CategoryAllergenPresetFailure,
  type CategoryAllergenPresetView,
} from '../categories/category-allergen-presets';

export interface CategoryAllergenPresetReadInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-category.read-allergen-preset` (diet and allergen DA3 part 5b): the allergen preset of
 * a category for the admin panel, any status: what the category holds itself and the preset a
 * product in it starts from (its own, else the nearest ancestor's). An unknown category, or one of
 * another Market, is not found. Rule: the key `catalog.category-tree.view` and the admin population.
 */
export class CategoryAllergenPresetRead extends UseCase<
  CategoryAllergenPresetReadInput,
  CategoryAllergenPresetView,
  CategoryAllergenPresetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-allergen-preset-read',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryAllergenPresetDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CategoryAllergenPresetReadInput,
  ): Promise<Result<CategoryAllergenPresetView, CategoryAllergenPresetFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, ['categoryId']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<CategoryAllergenPresetView, CategoryAllergenPresetFailure>(
        market,
        async () => {
          const found = await deps.presets.chainOf(market, id.value);
          if (found === null) return err({ code: 'category.not-found' } as const);
          const rows = await deps.presets.rowsOf(market, found.chain);
          const offered = await deps.dietFactsReader.offeredAllergens(market);
          return ok(viewFrom(id.value, offered, rows, found.chain));
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
