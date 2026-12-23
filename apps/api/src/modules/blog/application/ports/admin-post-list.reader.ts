import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  PostListCursor,
  PostListFilter,
  PostSort,
  PostStatusCounts,
} from '../../domain/admin-post-list';
import type { PostListRow } from './blog.repository';

/**
 * A row of the admin list: the post, its title and, from the same version (the open one, else the
 * live one), its category and tags (blog upgrade PR 1.3).
 */
export interface AdminPostListRow extends PostListRow {
  readonly categoryId: string | null;
  readonly tagIds: readonly string[];
}

/** A category as the list names it: the tree facts and its names (locale to name). */
export interface ListCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly shown: boolean;
  readonly mergedIntoId: string | null;
  readonly archivedAt: unknown;
  readonly names: ReadonlyMap<string, string>;
}

/** A tag of the list; `mergedIntoId` set on a tag merged into another (blog upgrade PR 1.2). */
export interface ListTag {
  readonly id: string;
  readonly name: string;
  readonly mergedIntoId: string | null;
}

/**
 * The categories and tags (every state) of the Market, for the filter sets and the export names.
 */
export interface ListTaxonomy {
  readonly categories: readonly ListCategory[];
  readonly tags: readonly ListTag[];
}

export const ADMIN_POST_LIST_READER = Symbol('ADMIN_POST_LIST_READER');

/**
 * The reads of the admin Blog posts list (list 26) and its export, each inside a read-only unit
 * of the caller's Market: never a row of another Market. The category and tag filters match a post
 * by its live or its open version; the category one reads the set of `categoryFilterSet`
 * (domain/taxonomy-tree.ts), the set the category's `allWithSubcategories` count counts.
 */
export interface AdminPostListReader {
  /** One page in `sort`; with `after`, newest created first after that key (Previous/Next). */
  page(
    market: MarketContext,
    filter: PostListFilter,
    sort: PostSort,
    offset: number,
    limit: number,
    after?: PostListCursor | null,
  ): Promise<readonly AdminPostListRow[]>;
  /** The ids of the matching posts in `sort`, at most `limit` (the export fixes them first). */
  idsPage(
    market: MarketContext,
    filter: PostListFilter,
    sort: PostSort,
    limit: number,
  ): Promise<readonly Id<'BlogPost'>[]>;
  count(market: MarketContext, filter: PostListFilter): Promise<number>;
  /** The posts of the Market by status, from one grouped statement. */
  countByStatus(market: MarketContext): Promise<PostStatusCounts>;
  /** Every category (merged and archived ones included) and tag of the Market. */
  taxonomy(market: MarketContext): Promise<ListTaxonomy>;
  /** The named posts of the Market, in any order; an id of another Market is left out. */
  byIds(
    market: MarketContext,
    ids: readonly Id<'BlogPost'>[],
  ): Promise<readonly AdminPostListRow[]>;
}
