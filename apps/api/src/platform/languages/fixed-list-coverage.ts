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

/** One name of a fixed list as buyers read it in a language, with the name it translates. */
export interface FixedListText {
  readonly list: FixedListName;
  /**
   * What the name belongs to, in codes that an admin knows: `category:<slug>`, `attribute:<code>`,
   * `value:<attribute>/<value>`, `tag:<slug>` or `certificate:<code>`.
   */
  readonly ref: string;
  /**
   * What the flag is kept on: never changes for an entry. The `ref`, or `category:<id>` and `tag:<id>`, as
   * an admin can change those slugs.
   */
  readonly flagKey: string;
  readonly name: string;
  /** The name in the language asked as `original`; null when the owner has none. */
  readonly original: string | null;
}

/**
 * One owner of fixed lists (catalog, certification): counts for the languages publish gate, and the
 * names themselves for the flag "Needs human review" (ADR-0068 decision 5). Both are what buyers
 * read; the asking use case checks the caller's access. Each call runs its own read-only unit of
 * the owner; it is never called inside another unit.
 */
export interface FixedListCoverageSource {
  readonly lists: readonly FixedListName[];
  count(market: MarketContext, language: string): Promise<readonly FixedListCount[]>;
  /** The entries that `count` calls translated, each with its name. */
  names(
    market: MarketContext,
    language: string,
    original: string,
  ): Promise<readonly FixedListText[]>;
}

/**
 * Where the owners of fixed lists are bound at start (`LanguagesGateBindingModule`). Until every
 * list of {@link FIXED_LISTS} has a source, the gate's fixed-lists check is not done (fail closed).
 */
export interface FixedListCoverageRegistry {
  bind(source: FixedListCoverageSource): void;
}

export const FIXED_LIST_COVERAGE = Symbol('FIXED_LIST_COVERAGE');
