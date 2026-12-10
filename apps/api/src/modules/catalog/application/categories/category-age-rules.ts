import type { Clock } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CategoryAgeRule, EffectiveAgeRule } from '../../domain/category-age-rule';
import type { AgeRuleRegions, CategoryAgeRuleStore } from '../ports/category-age-rule.store';
import type { CategoryWriteFailure } from './category-editor';

/** The dependencies of the category age rule use cases (core group phase 4). */
export interface CategoryAgeRuleDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ageRules: CategoryAgeRuleStore;
  readonly ageRuleRegions: AgeRuleRegions;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type CategoryAgeRuleFailure =
  CategoryWriteFailure | { readonly code: 'age-rule.region-unknown' };

/** One rule on the page: its own or inherited from an ancestor category. */
export interface CategoryAgeRuleView {
  readonly regionCode: string | null;
  readonly minimumAge: number;
  readonly categoryId: string;
  readonly inherited: boolean;
}

/** What the page shows for one category: the Market's regions and every rule that applies. */
export interface CategoryAgeRulesView {
  readonly categoryId: string;
  /** The region codes a rule may name besides "whole Market". */
  readonly regions: readonly string[];
  /** The rules the category carries itself. */
  readonly own: readonly CategoryAgeRuleView[];
  /** The rules a product here is under (own and inherited, highest age per region). */
  readonly effective: readonly CategoryAgeRuleView[];
}

export function viewOf(
  categoryId: string,
  regions: readonly string[],
  own: readonly CategoryAgeRule[],
  effective: readonly EffectiveAgeRule[],
): CategoryAgeRulesView {
  const byRegion = (a: { regionCode: string | null }, b: { regionCode: string | null }) =>
    (a.regionCode ?? '') < (b.regionCode ?? '')
      ? -1
      : (a.regionCode ?? '') > (b.regionCode ?? '')
        ? 1
        : 0;
  return {
    categoryId,
    regions,
    own: [...own].sort(byRegion).map((rule) => ({
      regionCode: rule.regionCode,
      minimumAge: rule.minimumAge,
      categoryId: rule.categoryId,
      inherited: false,
    })),
    effective: effective.map((rule) => ({
      regionCode: rule.regionCode,
      minimumAge: rule.minimumAge,
      categoryId: rule.categoryId,
      inherited: rule.categoryId !== categoryId,
    })),
  };
}

/** The audit's region number: 0 the whole Market, otherwise the place in the Market's list. */
export const regionNoOf = (regions: readonly string[], regionCode: string | null): number =>
  regionCode === null ? 0 : regions.indexOf(regionCode) + 1;
