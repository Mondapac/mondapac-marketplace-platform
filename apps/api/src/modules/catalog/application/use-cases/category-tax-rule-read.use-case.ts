import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import { categoryIdOf, closedInput } from '../categories/category-admin-views';
import {
  readTaxTree,
  taxRuleView,
  type CategoryTaxDependencies,
  type CategoryTaxFailure,
  type CategoryTaxRuleView,
} from '../categories/category-tax-rules';
import type { AdminCategoryReader } from '../ports/admin-category.reader';

/**
 * `platform-category.read-tax-rule` (tax section PR 1.3): the tax rule of a category for the admin
 * panel, any status: what it says itself, the value "Use parent category" gives, the value new
 * products start with, and the published products there by the tax category they carry. An unknown
 * category, or one of another Market, is not found. Rule: the key `catalog.category-tree.view` and
 * the admin population.
 */
export class CategoryTaxRuleRead extends UseCase<
  Record<string, unknown>,
  CategoryTaxRuleView,
  CategoryTaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-tax-rule-read',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      CategoryTaxDependencies,
      'unitOfWork' | 'store' | 'taxRules' | 'policy'
    > & { readonly adminCategoryReader: Pick<AdminCategoryReader, 'treeVersion'> },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryTaxRuleView, CategoryTaxFailure>> {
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
      return await deps.unitOfWork.run<CategoryTaxRuleView, CategoryTaxFailure>(
        market,
        async () => {
          const treeVersion = await deps.adminCategoryReader.treeVersion(market);
          const tree = await readTaxTree(deps, market);
          if (tree === null) return err({ code: 'access.unavailable' } as const);
          const category = tree.nodes.find((node) => node.id === id.value);
          if (category === undefined) return err({ code: 'category.not-found' } as const);
          return ok(await taxRuleView(deps, market, tree, treeVersion, category));
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
