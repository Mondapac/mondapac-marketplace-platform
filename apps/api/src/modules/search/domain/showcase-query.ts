import { err, ok, parseId, parseIdList } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { MAX_PAGE_SIZE, type SearchValidationFailed } from './search-query';

// The buyer read of showcases (design v5, section 8; Hassan, design review must 1): the request
// names only showcase ids, the page's category and the buyer's language. What each showcase shows
// (source, filters, order, count, window) is read by the server from its live version; nothing
// else is accepted.

/** The most showcases one request answers: a page holds at most 8 (storefront's cap). */
export const MAX_SHOWCASES_PER_REQUEST = 8;

/** What the buyer app asked, as the transport hands it over: text, not yet checked. */
export interface ShowcasesRequest {
  /** Comma-separated showcase ids, in the page's order (top first). */
  readonly ids?: string | undefined;
  /** The category of the page the showcases are on (the "this page" source), or absent. */
  readonly category?: string | undefined;
  /**
   * The product page's own product (related products phase 0): the open product is left out of
   * every showcase of the page. An unknown, hidden or archived product changes nothing.
   */
  readonly product?: string | undefined;
  /**
   * The buyer's language (`fa`, `ar`…), or absent: the admin's own titles then come in it where
   * a Reviewed translation exists, else in English (showcases phase 2).
   */
  readonly language?: string | undefined;
}

/** A language code as the buyer site sends it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

/** A checked request. */
export interface ShowcasesQuery {
  readonly showcaseIds: readonly Id<'StorefrontShowcase'>[];
  readonly pageCategoryId: Id<'Category'> | null;
  /** The product to leave out of every showcase (the product page's own), or null. */
  readonly excludeProductId: Id<'Product'> | null;
  /** The buyer's language, or null: the English. */
  readonly language: string | null;
}

/**
 * Checks a showcases request (pure): 1 to {@link MAX_SHOWCASES_PER_REQUEST} distinct canonical
 * UUIDs (comma-separated), an optional category UUID and an optional language code (two or three
 * lower-case letters). Field paths only, never the values.
 */
export function parseShowcasesQuery(
  request: ShowcasesRequest,
): Result<ShowcasesQuery, SearchValidationFailed> {
  const fields: { path: string; code: string }[] = [];
  const showcaseIds =
    request.ids === undefined || request.ids === ''
      ? null
      : parseIdList<'StorefrontShowcase'>(request.ids, MAX_SHOWCASES_PER_REQUEST);
  if (showcaseIds === null) {
    fields.push({ path: 'ids', code: request.ids === undefined ? 'required' : 'format' });
  }
  let pageCategoryId: Id<'Category'> | null = null;
  if (request.category !== undefined && request.category !== '') {
    const parsed = parseId<'Category'>(request.category);
    if (!parsed.ok) fields.push({ path: 'category', code: 'format' });
    else pageCategoryId = parsed.value;
  }
  let excludeProductId: Id<'Product'> | null = null;
  if (request.product !== undefined && request.product !== '') {
    const parsed = parseId<'Product'>(request.product);
    if (!parsed.ok) fields.push({ path: 'product', code: 'format' });
    else excludeProductId = parsed.value;
  }
  let language: string | null = null;
  if (request.language !== undefined && request.language !== '') {
    if (!LANGUAGE.test(request.language)) fields.push({ path: 'language', code: 'format' });
    else language = request.language;
  }
  if (fields.length > 0 || showcaseIds === null) return err({ code: 'validation.failed', fields });
  return ok({ showcaseIds, pageCategoryId, excludeProductId, language });
}

/** A whole number of milliseconds a cached showcase answer is kept, at most (design section 8). */
export const SHOWCASE_CACHE_MS = 30_000;
/** The most cached showcase answers kept per instance (oldest dropped first). */
export const SHOWCASE_CACHE_ENTRIES = 2000;
/**
 * Best-selling brands and categories count their products in this many first sales ranks of the
 * window (design v5: «۱۰۰ رتبهٔ اول»).
 */
export const SHOWCASE_TILE_RANKS = 100;
/** The small cache part of answers that depend on the page's category (\"this page\" sources). */
export const SHOWCASE_PAGE_CACHE_ENTRIES = 200;

/**
 * Related sources (related products design v2, section 3.1): "similar" scores at most this many
 * candidate Offers of the open product's deepest category, and widens to the parent category when
 * fewer than {@link SIMILAR_MIN_PRODUCTS} other products are found there.
 */
export const SIMILAR_CANDIDATE_CAP = 200;
export const SIMILAR_MIN_PRODUCTS = 8;
/** How many of the open product's own Offers are read to find its featured Offer. */
export const OPEN_PRODUCT_OFFERS = 20;
/** The partners asked of ordering's product pairs (its own maximum). */
export const BOUGHT_TOGETHER_LIMIT = 24;
/**
 * The cache part of answers that depend on the open product (related sources): its key names the
 * product, so it is kept small (oldest dropped first) and a crawler of many products cannot fill
 * the memory.
 */
export const SHOWCASE_RELATED_CACHE_ENTRIES = 500;

/** How many candidates a source reads before checks, filters and the per-seller cap. */
export const SHOWCASE_CANDIDATE_DEPTH = 120;
/**
 * How many documents a source that browses (a category, a brand, a seller, the newest) reads: twice
 * the candidates, because the showcase's own filters drop some of them.
 */
export const SHOWCASE_BROWSE_DEPTH = SHOWCASE_CANDIDATE_DEPTH * 2;
/**
 * The most documents one browse of the search index may ask for: a buyer's page and the one more
 * that tells whether a next page exists, or what a showcase source reads. Made from the callers'
 * own depths, so the reader's bound can never be below what one of them asks.
 */
export const MAX_BROWSE_LIMIT = Math.max(
  MAX_PAGE_SIZE + 1,
  SHOWCASE_BROWSE_DEPTH,
  SIMILAR_CANDIDATE_CAP,
);
/** How many sales ranks are read per page; a category filter pages through every rank. */
export const SALES_RANK_PAGE = 1000;
/** The most ranks read for one showcase (ordering keeps at most 5000 per period). */
export const SALES_RANK_READ_LIMIT = 5000;
/** How many of each product's Offers are read to find one that can be shown. */
export const OFFERS_PER_PRODUCT = 5;
