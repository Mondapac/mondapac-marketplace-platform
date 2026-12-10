import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import { effectiveAgeRules } from '../../domain/category-age-rule';
import { categoryIdOf, closedInput } from '../categories/category-admin-views';
import {
  viewOf,
  type CategoryAgeRuleDependencies,
  type CategoryAgeRuleFailure,
  type CategoryAgeRulesView,
} from '../categories/category-age-rules';

export interface CategoryAgeRulesReadInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-category.read-age-rules` (core group phase 4): the age rules of a category for the
 * admin panel, any status: the rules it carries itself and the rules a product in it is under
 * (its own and those of its ancestors, the highest age per region). An unknown category, or one of
 * another Market, is not found. Rule: the key `catalog.category-tree.view` and the admin population.
 */
export class CategoryAgeRulesRead extends UseCase<
  CategoryAgeRulesReadInput,
  CategoryAgeRulesView,
  CategoryAgeRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-age-rules-read',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryAgeRuleDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CategoryAgeRulesReadInput,
  ): Promise<Result<CategoryAgeRulesView, CategoryAgeRuleFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, ['categoryId']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const { deps } = this;
    let outcome: Result<CategoryAgeRulesView, CategoryAgeRuleFailure>;
    try {
      outcome = await deps.unitOfWork.run<CategoryAgeRulesView, CategoryAgeRuleFailure>(
        market,
        async () => {
          const found = await deps.ageRules.chainOf(market, id.value);
          if (found === null) return err({ code: 'category.not-found' } as const);
          const rules = await deps.ageRules.rulesOf(market, found.chain);
          return ok(
            viewOf(
              id.value,
              deps.ageRuleRegions.regionsOf(market),
              rules.filter((rule) => rule.categoryId === id.value),
              effectiveAgeRules(found.chain, rules),
            ),
          );
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
    return outcome;
  }
}
