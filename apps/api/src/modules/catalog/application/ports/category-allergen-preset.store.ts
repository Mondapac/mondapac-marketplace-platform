import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AllergenPreset, AllergenPresetRow } from '../../domain/category-allergen-preset';
import type { CategoryChain } from './category-age-rule.store';

/**
 * The store of category allergen presets (diet and allergen DA3 part 5b;
 * `catalog.category_allergen_presets`). Every method runs in the open unit of the use case,
 * through the Market-scoped client.
 */
export interface CategoryAllergenPresetStore {
  /** The category with its ancestors, or null when this Market has no such category. */
  chainOf(market: MarketContext, id: Id<'Category'>): Promise<CategoryChain | null>;

  /** The chains of these categories; a category this Market does not have is absent. */
  chainsOf(
    market: MarketContext,
    ids: readonly Id<'Category'>[],
  ): Promise<readonly CategoryChain[]>;

  /** Every row held by any of these categories. */
  rowsOf(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly AllergenPresetRow[]>;

  /**
   * Makes the category's own preset exactly `preset` (an empty one removes it). Answers the preset
   * it held before.
   */
  replace(
    market: MarketContext,
    categoryId: Id<'Category'>,
    preset: AllergenPreset,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<AllergenPreset>;
}

export const CATEGORY_ALLERGEN_PRESET_STORE = Symbol('CATEGORY_ALLERGEN_PRESET_STORE');
