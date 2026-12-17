import { cardsOf, isObject } from './home-source.ts';
import type { PhotoUrl } from './photos.ts';
import type { WalkChunk } from './product-walk.ts';
import type { ShelfCard } from './types.ts';

// The Offers page (`/offers`): the specials shelf of the home page as a page of its own. The route
// `GET search/specials?limit=24&page=N` pages the shelf (newest special first, `hasMore`, no total
// or category chips yet; those wait for the API, see docs/future-enhancements). A page of the site's
// listing is cut from these chunks like a brand's or a store's (./product-walk.ts). Every answer is
// checked here before it becomes a card (./home-source.ts `cardsOf`).

/** The most the specials route answers in one chunk. */
export const OFFERS_CHUNK = 24;
/** The API refuses a page beyond this (search `MAX_SHELF_PAGE`). */
export const OFFERS_MAX_PAGE = 100;

/** The API path of one chunk of the specials shelf. */
export const offersPath = (apiPage: number): string =>
  `search/specials?limit=${OFFERS_CHUNK}&page=${apiPage}`;

export type OffersPage =
  | {
      readonly kind: 'ok';
      readonly items: readonly ShelfCard[];
      /** The first page the list holds, and the products one page holds. */
      readonly page: number;
      readonly pageSize: number;
      readonly hasMore: boolean;
    }
  | { readonly kind: 'failed' };

/**
 * One chunk of the shelf from a specials answer; a body that is no shelf (no `items` list, no
 * boolean `hasMore`) is undefined, a failed read, never an empty page.
 */
export function offersChunkOf(
  body: unknown,
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null,
): WalkChunk | undefined {
  if (!isObject(body) || !Array.isArray(body.items) || typeof body.hasMore !== 'boolean') {
    return undefined;
  }
  return { cards: cardsOf(body, slugs, photo), hasMore: body.hasMore };
}
