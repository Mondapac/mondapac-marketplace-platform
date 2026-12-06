import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The fixed lists a buyer sees in their language (language module build phase 10; design 5.2): the
 * names an admin keeps per language in the module that owns them. The publish gate counts how many
 * of them have a name in the language being published.
 */
export const FIXED_LISTS = [
  'categories',
  'attributes',
  'attribute-values',
  'tags',
  'certificates',
] as const;
export type FixedListName = (typeof FIXED_LISTS)[number];

/** How many entries of one list are shown to buyers, and how many of those have a name in the language. */
export interface FixedListCount {
  readonly list: FixedListName;
  readonly total: number;
  readonly translated: number;
}

/**
 * One owner of fixed lists (catalog, certification). Answers counts only, never a name or an id:
 * the asking use case (the languages publish gate) checks the caller's access. Each call runs its
 * own read-only unit of the owner; it is never called inside another unit.
 */
export interface FixedListCoverageSource {
  readonly lists: readonly FixedListName[];
  count(market: MarketContext, language: string): Promise<readonly FixedListCount[]>;
}

/**
 * Where the owners of fixed lists are bound at start (`LanguagesGateBindingModule`). Until every
 * list of {@link FIXED_LISTS} has a source, the gate's fixed-lists check is not done (fail closed).
 */
export interface FixedListCoverageRegistry {
  bind(source: FixedListCoverageSource): void;
}

export const FIXED_LIST_COVERAGE = Symbol('FIXED_LIST_COVERAGE');
