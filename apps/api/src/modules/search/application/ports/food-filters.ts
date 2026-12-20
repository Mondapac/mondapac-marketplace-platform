import type { CallContext } from '@mondapac/shared-kernel';
import type { FilterDefinition } from './search-filters';

/**
 * The food filters of a listing (diet and allergen plan, DA2 part 3b), on the diet facets the
 * index holds (`food-diet=<diet>`, `food-free-from=<allergen>`; domain/diet-facets.ts).
 */
export interface FoodFilterSet {
  /** `food-diet` and `food-free-from`, both `choice`, options in the Market's order. */
  readonly definitions: readonly FilterDefinition[];
  /** Percent of a scope's products with a complete statement before "Free from" is offered. */
  readonly freeFromCoveragePercent: number;
}

/**
 * Whether the buyer site shows food data (`food-buyer-display`) and the words of the filters.
 * `off`: the switch is off, so no food filter is offered or applied. `null`: the words could not
 * be read; a request that asks a food filter then fails closed, never a list it did not check.
 */
export interface FoodFilterSource {
  foodFilters(
    context: CallContext,
    locale: string,
  ): Promise<
    { readonly state: 'on'; readonly set: FoodFilterSet } | { readonly state: 'off' } | null
  >;
}

export const FOOD_FILTER_SOURCE = Symbol('SEARCH_FOOD_FILTER_SOURCE');
