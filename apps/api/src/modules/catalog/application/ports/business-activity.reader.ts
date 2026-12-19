import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BusinessActivityState, BusinessActivityStatus } from '../../domain/business-activity';
import type { ActivityRevisionRecord } from '../../domain/business-activity-revision';

export interface BusinessActivityListQuery {
  readonly status: BusinessActivityStatus | null;
  /** Matches a name in any locale or the code; case-insensitive. */
  readonly search: string | null;
  /** Created at or after this instant (inclusive). */
  readonly createdFrom?: Temporal.Instant | null;
  /** Created before this instant (exclusive). */
  readonly createdTo?: Temporal.Instant | null;
  readonly afterId: Id<'BusinessActivity'> | null;
  readonly limit: number;
}

/** `sellers` sorts by how many sellers carry the activity: the use case orders, not the reader. */
export const ACTIVITY_SORTS = ['code', 'status', 'created', 'updated', 'sellers'] as const;
export type ActivitySort = (typeof ACTIVITY_SORTS)[number];

/** The filter shared by a page read and its count. */
export interface BusinessActivityPageFilter {
  readonly status: BusinessActivityStatus | null;
  readonly search: string | null;
  /** Created at or after this instant (inclusive). */
  readonly createdFrom?: Temporal.Instant | null;
  /** Created before this instant (exclusive). */
  readonly createdTo?: Temporal.Instant | null;
  /** Only activities linking this category directly. */
  readonly categoryId?: Id<'Category'> | null;
  /** Only activities that link no category. */
  readonly onlyWithoutCategories?: boolean;
}

/** One page of the numbered read: `offset` rows are skipped; ties end on the id. */
export interface BusinessActivityPageQuery extends BusinessActivityPageFilter {
  readonly sort: ActivitySort;
  readonly direction: 'asc' | 'desc';
  readonly offset: number;
  readonly limit: number;
}

export interface BusinessActivityListPage {
  readonly items: readonly BusinessActivityState[];
  /** The `afterId` of the next page; null on the last page. */
  readonly nextAfterId: Id<'BusinessActivity'> | null;
}

/** The most active activities a seller-facing list returns; the admin keeps the set small. */
export const ACTIVE_ACTIVITIES_CAP = 200;

/** The reads of the business-activity package, in a read-only unit. */
export interface BusinessActivityReader {
  /** By code, then id; keyset-paged. */
  list(market: MarketContext, query: BusinessActivityListQuery): Promise<BusinessActivityListPage>;

  /** A page of the numbered read (the caller asks for one extra row to see a next page). */
  page(
    market: MarketContext,
    query: BusinessActivityPageQuery,
  ): Promise<readonly BusinessActivityState[]>;

  /** The activities matching the filter, over all pages. */
  count(market: MarketContext, filter: BusinessActivityPageFilter): Promise<number>;

  /**
   * How many published products carry one of these categories in their published revision (a
   * product counts once). Zero for an empty list.
   */
  publishedProductCount(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<number>;

  /**
   * Published products carrying one of these categories in their published revision (a product
   * counts once), split by product scope: `platform` counts PLATFORM products only, `all` both.
   * Optionally leaves out products that also carry one of `unless` (still in reach). Zero for an
   * empty list.
   */
  publishedProductReach(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
    unless?: readonly Id<'Category'>[],
  ): Promise<{ readonly all: number; readonly platform: number }>;

  /**
   * The revisions of one activity, newest first: those numbered below `beforeNo` (all when null),
   * at most `limit`. The history of a deleted activity is kept but no longer read.
   */
  revisions(
    market: MarketContext,
    activityId: Id<'BusinessActivity'>,
    beforeNo: number | null,
    limit: number,
  ): Promise<readonly ActivityRevisionRecord[]>;

  /** The ACTIVE activities of the Market, by code (at most {@link ACTIVE_ACTIVITIES_CAP}). */
  listActive(market: MarketContext): Promise<readonly BusinessActivityState[]>;

  /** The activities of the Market with these ids, in any status (an unknown id is absent). */
  byIds(
    market: MarketContext,
    ids: readonly Id<'BusinessActivity'>[],
  ): Promise<readonly BusinessActivityState[]>;

  /** Which of these ids are activities of the Market with status `active`. */
  activeIds(
    market: MarketContext,
    ids: readonly Id<'BusinessActivity'>[],
  ): Promise<ReadonlySet<Id<'BusinessActivity'>>>;
}

export const BUSINESS_ACTIVITY_READER = Symbol('BUSINESS_ACTIVITY_READER');
