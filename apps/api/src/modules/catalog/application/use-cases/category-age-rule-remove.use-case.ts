import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_EDIT } from '../../contracts/permissions';
import { PlatformCategoryAgeRuleChangedAudit } from '../../domain/audit';
import { effectiveAgeRules, regionOf } from '../../domain/category-age-rule';
import { isEditable } from '../../domain/category-edit';
import { categoryIdOf, closedInput, editorAccountOf } from '../categories/category-editor';
import {
  regionNoOf,
  viewOf,
  type CategoryAgeRuleDependencies,
  type CategoryAgeRuleFailure,
  type CategoryAgeRulesView,
} from '../categories/category-age-rules';

export interface CategoryAgeRuleRemoveInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-category.remove-age-rule` (core group phase 4): an admin removes the age rule of an
 * active or hidden category for the whole Market (`regionCode` null) or one region. Removing a rule
 * that is not there writes nothing and answers as the category stands. The rules of ancestors
 * still apply to the category: this removes only its own. Records
 * `catalog.platform-category.age-rule-changed`. Rule: the key `catalog.category-tree.edit`;
 * refused in an acting-as session.
 */
export class CategoryAgeRuleRemove extends UseCase<
  CategoryAgeRuleRemoveInput,
  CategoryAgeRulesView,
  CategoryAgeRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-age-rule-remove',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryAgeRuleDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CategoryAgeRuleRemoveInput,
  ): Promise<Result<CategoryAgeRulesView, CategoryAgeRuleFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'regionCode']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const { market } = context;
    const { deps } = this;
    const regions = deps.ageRuleRegions.regionsOf(market);
    const region = regionOf(body.value['regionCode'], regions);
    if (!region.ok) return region;
    try {
      return await deps.unitOfWork.run<CategoryAgeRulesView, CategoryAgeRuleFailure>(
        market,
        async () => {
          const found = await deps.ageRules.chainOf(market, id.value);
          if (found === null) return err({ code: 'category.not-found' } as const);
          if (!isEditable(found.status)) return err({ code: 'category.not-editable' } as const);
          const before = await deps.ageRules.remove(market, id.value, region.value);
          if (before !== null) {
            const regionNo = regionNoOf(regions, region.value);
            await deps.audit.record(
              context,
              PlatformCategoryAgeRuleChangedAudit.entry(id.value, {
                before: { regionNo, minimumAge: before },
                after: { regionNo, minimumAge: null },
              }),
            );
          }
          const rules = await deps.ageRules.rulesOf(market, found.chain);
          return ok(
            viewOf(
              id.value,
              regions,
              rules.filter((entry) => entry.categoryId === id.value),
              effectiveAgeRules(found.chain, rules),
            ),
          );
        },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
