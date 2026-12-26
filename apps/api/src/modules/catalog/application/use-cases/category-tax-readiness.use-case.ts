import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import { isEditable } from '../../domain/category-edit';
import { categoriesWithoutTaxRule } from '../../domain/category-tax-rule';
import { readTaxTree, type CategoryTaxDependencies } from '../categories/category-tax-rules';

/** The live categories, and those where neither they nor a parent says a tax category. */
export interface CategoryTaxReadinessView {
  readonly categories: number;
  readonly withoutRule: number;
}

export type CategoryTaxReadinessFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

/**
 * `platform-category.tax-readiness` (tax section PR 1.1): how many live categories have no tax rule, for
 * the readiness list of the Tax settings page. "The seller must choose" is a rule. Rule: the key
 * `catalog.category-tree.view` and the admin population.
 */
export class CategoryTaxReadiness extends UseCase<
  Record<string, never>,
  CategoryTaxReadinessView,
  CategoryTaxReadinessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-tax-readiness',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      CategoryTaxDependencies,
      'unitOfWork' | 'store' | 'taxRules' | 'policy'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CategoryTaxReadinessView, CategoryTaxReadinessFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<CategoryTaxReadinessView, CategoryTaxReadinessFailure>(
        market,
        async () => {
          const tree = await readTaxTree(deps, market);
          if (tree === null) return err({ code: 'access.unavailable' } as const);
          const live = tree.nodes.filter((node) => isEditable(node.status));
          return ok({
            categories: live.length,
            withoutRule: categoriesWithoutTaxRule(tree.nodes, tree.rules).length,
          });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
