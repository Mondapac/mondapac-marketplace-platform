import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { SearchValidationFailed } from './search-query';

/** The most products one shelf read answers: storefront's `MAX_SHELF_PRODUCTS`. */
export const MAX_SHELF_SIZE = 24;
export const DEFAULT_SHELF_SIZE = 12;

/** What the buyer app asked for a shelf, as the transport hands it over. */
export interface ShelfRequest {
  readonly category?: string | undefined;
  readonly limit?: number | undefined;
  /** Only the specials shelf pages: the page number (1 and up); absent = the first shelf. */
  readonly page?: number | undefined;
}

/** The most pages the specials shelf answers. */
export const MAX_SHELF_PAGE = 100;

/** A checked shelf request. */
export interface ShelfQuery {
  /** Only Offers of this platform category, or null for the whole Market. */
  readonly categoryId: Id<'Category'> | null;
  readonly limit: number;
  /** The asked page, or null when the request did not page (the first shelf, as before). */
  readonly page: number | null;
}

/** Checks a shelf request (pure): an optional category id and a limit of 1 to 24 (default 12). */
export function parseShelfQuery(request: ShelfRequest): Result<ShelfQuery, SearchValidationFailed> {
  let categoryId: Id<'Category'> | null = null;
  if (request.category !== undefined && request.category !== '') {
    const parsed =
      typeof request.category === 'string' ? parseId<'Category'>(request.category) : null;
    if (parsed === null || !parsed.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'category', code: 'format' }] });
    }
    categoryId = parsed.value;
  }
  const limit = request.limit ?? DEFAULT_SHELF_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SHELF_SIZE) {
    return err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
  }
  const page = request.page ?? null;
  if (page !== null && (!Number.isInteger(page) || page < 1 || page > MAX_SHELF_PAGE)) {
    return err({ code: 'validation.failed', fields: [{ path: 'page', code: 'range' }] });
  }
  return ok({ categoryId, limit, page });
}

/** How many partner Offers are asked of ordering: its most, enough to fill a shelf after drops. */
export const BOUGHT_TOGETHER_DEPTH = 24;

/** What the buyer app asked for a bought-together shelf, as the transport hands it over. */
export interface BoughtTogetherRequest {
  readonly offer?: string | undefined;
  readonly limit?: number | undefined;
}

/** A checked bought-together request. */
export interface BoughtTogetherQuery {
  readonly offerId: Id<'Offer'>;
  readonly limit: number;
}

/** Checks a bought-together request (pure): a required Offer id and a limit of 1 to 24 (default 12). */
export function parseBoughtTogetherQuery(
  request: BoughtTogetherRequest,
): Result<BoughtTogetherQuery, SearchValidationFailed> {
  const parsed =
    typeof request.offer === 'string' && request.offer !== ''
      ? parseId<'Offer'>(request.offer)
      : null;
  if (parsed === null || !parsed.ok) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'offer', code: request.offer === undefined ? 'required' : 'format' }],
    });
  }
  const limit = request.limit ?? DEFAULT_SHELF_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SHELF_SIZE) {
    return err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
  }
  return ok({ offerId: parsed.value, limit });
}
