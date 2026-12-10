import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_EDIT } from '../../contracts/permissions';
import { PlatformCategoryAgeRuleChangedAudit } from '../../domain/audit';
import { effectiveAgeRules, minimumAgeOf, regionOf } from '../../domain/category-age-rule';
import { isEditable } from '../../domain/category-edit';
import { categoryIdOf, closedInput, editorAccountOf } from '../categories/category-editor';
import {
  regionNoOf,
  viewOf,
  type CategoryAgeRuleDependencies,
  type CategoryAgeRuleFailure,
  type CategoryAgeRulesView,
} from '../categories/category-age-rules';

export interface CategoryAgeRuleSetInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-category.set-age-rule` (core group phase 4): an admin sets the minimum buyer age of an
 * active or hidden category for the whole Market (`regionCode` null) or for one region (state) of
 * it; a second set for the same place replaces the age. The law of a place decides this, so it is
 * a category rule, never a seller field; products inherit it from the category and its ancestors.
 * The age is 16, 18 or 21; the region must be one of the Market's regions. One unit writes the rule
 * and records `catalog.platform-category.age-rule-changed`; a rule set to the age it already holds
 * writes nothing. The category tree is not changed (no category version, no tree version), so a
 * page open on the category stays current. A category of another Market is not found. Rule: the key
 * `catalog.category-tree.edit`; refused in an acting-as session.
 */
export class CategoryAgeRuleSet extends UseCase<
  CategoryAgeRuleSetInput,
  CategoryAgeRulesView,
  CategoryAgeRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-age-rule-set',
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
    input: CategoryAgeRuleSetInput,
  ): Promise<Result<CategoryAgeRulesView, CategoryAgeRuleFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'regionCode', 'minimumAge']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const { market } = context;
    const { deps } = this;
    const regions = deps.ageRuleRegions.regionsOf(market);
    const region = regionOf(body.value['regionCode'], regions);
    if (!region.ok) return region;
    const age = minimumAgeOf(body.value['minimumAge']);
    if (!age.ok) return age;
    try {
      return await deps.unitOfWork.run<CategoryAgeRulesView, CategoryAgeRuleFailure>(
        market,
        async () => {
          const found = await deps.ageRules.chainOf(market, id.value);
          if (found === null) return err({ code: 'category.not-found' } as const);
          if (!isEditable(found.status)) return err({ code: 'category.not-editable' } as const);
          const rule = { categoryId: id.value, regionCode: region.value, minimumAge: age.value };
          const before = await deps.ageRules.set(market, rule, accountId, deps.clock.now());
          if (before !== age.value) {
            const regionNo = regionNoOf(regions, region.value);
            await deps.audit.record(
              context,
              PlatformCategoryAgeRuleChangedAudit.entry(id.value, {
                before: { regionNo, minimumAge: before },
                after: { regionNo, minimumAge: age.value },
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
