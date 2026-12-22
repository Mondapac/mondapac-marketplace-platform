import { err, ok, parseId, parseIdList } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { SearchValidationFailed } from './search-query';

// The buyer read of showcases (design v5, section 8; Hassan, design review must 1): the request
// names only showcase ids and the page's category. What each showcase shows (source, filters,
// order, count, window) is read by the server from its live version; nothing else is accepted.

/** The most showcases one request answers: a page holds at most 8 (storefront's cap). */
export const MAX_SHOWCASES_PER_REQUEST = 8;

/** What the buyer app asked, as the transport hands it over: text, not yet checked. */
export interface ShowcasesRequest {
  /** Comma-separated showcase ids, in the page's order (top first). */
  readonly ids?: string | undefined;
  /** The category of the page the showcases are on (the "this page" source), or absent. */
  readonly category?: string | undefined;
}

/** A checked request. */
export interface ShowcasesQuery {
  readonly showcaseIds: readonly Id<'StorefrontShowcase'>[];
  readonly pageCategoryId: Id<'Category'> | null;
}

/**
 * Checks a showcases request (pure): 1 to {@link MAX_SHOWCASES_PER_REQUEST} distinct canonical
 * UUIDs (comma-separated) and an optional category UUID. Field paths only, never the values.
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
  if (fields.length > 0 || showcaseIds === null) return err({ code: 'validation.failed', fields });
  return ok({ showcaseIds, pageCategoryId });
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

/** How many candidates a source reads before checks, filters and the per-seller cap. */
export const SHOWCASE_CANDIDATE_DEPTH = 120;
/** How many sales ranks are read per page; a category filter pages through every rank. */
export const SALES_RANK_PAGE = 1000;
/** The most ranks read for one showcase (ordering keeps at most 5000 per period). */
export const SALES_RANK_READ_LIMIT = 5000;
/** How many of each product's Offers are read to find one that can be shown. */
export const OFFERS_PER_PRODUCT = 5;
