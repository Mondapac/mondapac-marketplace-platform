import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CategoryText } from '../../domain/category-edit';
import type { CategoryName, CategoryStatus } from '../../domain/platform-category';

/** One revision of a category as its History tab reads it (revision history phase 2). */
export interface CategoryHistoryRevisionRecord {
  readonly revisionNo: number;
  /**
   * created | renamed | moved | merged | archived | details-changed | reordered | hidden | shown |
   * slug-changed | discarded.
   */
  readonly changeKind: string;
  readonly authorKind: 'seed' | 'admin';
  /** Null exactly when the author is the seed. */
  readonly authorAccountId: Id<'Account'> | null;
  readonly parentId: Id<'Category'> | null;
  /** The reason given for a move, merge or archive; null otherwise. */
  readonly reason: string | null;
  /** The texts of the revision per locale, by locale (a name row with no text row is a text). */
  readonly texts: readonly CategoryText[];
  readonly createdAt: Temporal.Instant;
}

/** What the history of one category needs beyond its revisions. */
export interface CategoryHistoryFacts {
  readonly slug: string;
  readonly status: CategoryStatus;
  readonly mergedIntoId: Id<'Category'> | null;
  /** The slugs it used to have, oldest first, with when each was retired. */
  readonly retiredSlugs: readonly { readonly slug: string; readonly retiredAt: Temporal.Instant }[];
}

/** A category another revision names (a parent, a merge target): its slug and current names. */
export interface CategoryLabelRecord {
  readonly slug: string;
  readonly names: readonly CategoryName[];
}

/**
 * The reads behind the revision history of a category (revision history phase 2), each in the
 * caller's read-only unit and scoped to the request's Market: another Market's category is not
 * found. Keyset paged by revision number, so no silent cap.
 */
export interface CategoryHistoryReader {
  /** The current slug, status and retired slugs of a category; null for an unknown id. */
  facts(market: MarketContext, id: Id<'Category'>): Promise<CategoryHistoryFacts | null>;

  /** Revisions older than `below` (all when null), newest first, at most `limit`. */
  revisionsBelow(
    market: MarketContext,
    id: Id<'Category'>,
    below: number | null,
    limit: number,
  ): Promise<readonly CategoryHistoryRevisionRecord[]>;

  /** The slug and current names of each id found in the Market (any status); others are left out. */
  labelsOf(
    market: MarketContext,
    ids: readonly Id<'Category'>[],
  ): Promise<ReadonlyMap<string, CategoryLabelRecord>>;
}

export const CATEGORY_HISTORY_READER = Symbol('CATEGORY_HISTORY_READER');
