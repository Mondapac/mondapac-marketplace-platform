import { Temporal, type Id } from '@mondapac/shared-kernel';
import type { CategoryTaxRuleStore } from '../../src/modules/catalog/application/ports/category-tax-rule.store';
import type { CategoryTreeReader } from '../../src/modules/catalog/application/ports/category-tree.reader';

/**
 * The tax rules of some categories, for a test without a database (ADR-0073 decision 8): a tax
 * category code, or null for "seller must choose". Without any, every category lets the seller choose.
 */
export function fixedTaxRules(
  byCategory: Readonly<Record<string, string | null>> = {},
): Pick<CategoryTaxRuleStore, 'all'> {
  return {
    all: () =>
      Promise.resolve(
        Object.entries(byCategory).map(([categoryId, taxCategoryCode]) => ({
          categoryId: categoryId as Id<'Category'>,
          choice:
            taxCategoryCode === null ? ('seller-chooses' as const) : ('tax-category' as const),
          taxCategoryCode,
          version: 1,
          updatedAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
        })),
      ),
  };
}

/** A category tree with nothing in it. */
export const emptyCategoryTree = {
  nodes: () => Promise.resolve([]),
} as unknown as CategoryTreeReader;
