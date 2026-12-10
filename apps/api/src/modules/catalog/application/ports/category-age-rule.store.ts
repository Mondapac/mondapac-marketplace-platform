import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AgeRuleMinimum, CategoryAgeRule } from '../../domain/category-age-rule';
import type { CategoryStatus } from '../../domain/platform-category';

/** A category and the ids from it up to its root (the category first). */
export interface CategoryChain {
  readonly id: Id<'Category'>;
  readonly status: CategoryStatus;
  readonly chain: readonly Id<'Category'>[];
}

/**
 * The store of category age rules (core group phase 4; `catalog.category_age_rules`). Every method
 * runs in the open unit of the use case, through the Market-scoped client.
 */
export interface CategoryAgeRuleStore {
  /** The category with its ancestors, or null when this Market has no such category. */
  chainOf(market: MarketContext, id: Id<'Category'>): Promise<CategoryChain | null>;

  /** Every rule held by any of these categories. */
  rulesOf(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly CategoryAgeRule[]>;

  /**
   * Sets the rule of a category and region, creating or replacing it. Answers the age it held
   * before, or null when there was none.
   */
  set(
    market: MarketContext,
    rule: CategoryAgeRule,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<AgeRuleMinimum | null>;

  /** Removes the rule of a category and region. Answers the age it held, or null when none. */
  remove(
    market: MarketContext,
    categoryId: Id<'Category'>,
    regionCode: string | null,
  ): Promise<AgeRuleMinimum | null>;
}

export const CATEGORY_AGE_RULE_STORE = Symbol('CATEGORY_AGE_RULE_STORE');

/** The region (state) codes the Market's rules may name; empty when the Market has none. */
export interface AgeRuleRegions {
  regionsOf(market: MarketContext): readonly string[];
}

export const AGE_RULE_REGIONS = Symbol('AGE_RULE_REGIONS');
