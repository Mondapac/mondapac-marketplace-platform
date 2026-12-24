import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PublicCategoryDetails } from '../../domain/public-category';

/** The search keywords of one language of a category's published revision. */
export interface CategoryKeywords {
  readonly locale: string;
  readonly keywords: readonly string[];
}

/**
 * The reads behind the buyer site's category tree and slug resolver (categories C6a), beside
 * {@link CategoryTreeReader}. Each runs in the caller's read-only unit through the Market-scoped
 * client and reads platform categories of that Market only.
 */
export interface PublicCategoryReader {
  /** The menu switch, SEO fields, published short descriptions and picture of active categories. */
  details(
    market: MarketContext,
    limit: number,
  ): Promise<ReadonlyMap<Id<'Category'>, PublicCategoryDetails>>;
  /**
   * Per category, the number of published, not paused products with at least one listed Offer
   * that are on it in their published revision (directly; the caller folds the subtree). Only
   * categories with one or more; at most `limit` categories.
   */
  liveProductCounts(
    market: MarketContext,
    limit: number,
  ): Promise<ReadonlyMap<Id<'Category'>, number>>;
  /**
   * The search keywords of the published revision of each active category that has any, languages
   * in code order. For the search index only: keywords are never part of a public answer, so they
   * are not in {@link details}.
   */
  keywords(
    market: MarketContext,
    limit: number,
  ): Promise<ReadonlyMap<Id<'Category'>, readonly CategoryKeywords[]>>;
  /** The category that most recently retired `slug`, or null. */
  slugHistory(market: MarketContext, slug: string): Promise<Id<'Category'> | null>;
}

export const PUBLIC_CATEGORY_READER = Symbol('PUBLIC_CATEGORY_READER');
