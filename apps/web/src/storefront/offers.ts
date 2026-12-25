import type { OffersFilter } from '../offers/offers-filter.ts';
import { cardsOf, isObject } from './home-source.ts';
import { textOf } from './checks.ts';
import type { PhotoUrl } from './photos.ts';
import type { WalkChunk } from './product-walk.ts';
import type { StoreOfferLine } from './store-offers.ts';
import type { ShelfCard } from './types.ts';

// The Offers page (`/offers`, marketing plan PR 2.6): every product that costs less now, and the
// stores' own offers. The route `GET search/offers?limit=24&page=N` pages the products and filters
// them by category, area and store, with the count of each choice. A page of the site's listing is
// cut from these chunks like a brand's or a store's (./product-walk.ts). Every answer is checked
// here before it becomes a card (./home-source.ts `cardsOf`).

/** The most the offers route answers in one chunk. */
export const OFFERS_CHUNK = 24;

/** The API path of one chunk of the offers, under a filter (`category` is the category's id). */
export function offersPath(apiPage: number, filter: OffersFilter = {}): string {
  const params = new URLSearchParams({ limit: String(OFFERS_CHUNK), page: String(apiPage) });
  for (const key of ['category', 'area', 'store'] as const) {
    const value = filter[key];
    if (value !== undefined) params.set(key, value);
  }
  return `search/offers?${params.toString()}`;
}

/** One choice of a filter: its value in the address, its name and the products under it. */
export interface OffersChoice {
  readonly value: string;
  readonly name: string;
  readonly count: number;
}

export interface OffersFacets {
  readonly categories: readonly OffersChoice[];
  readonly areas: readonly OffersChoice[];
}

export type OffersPage =
  | {
      readonly kind: 'ok';
      readonly items: readonly ShelfCard[];
      /** The first page the list holds, and the products one page holds. */
      readonly page: number;
      readonly pageSize: number;
      readonly hasMore: boolean;
      /** The filter the list was read with. */
      readonly filter: OffersFilter;
      readonly facets: OffersFacets;
      /** The stores' own offers under the filter; none beside a category. */
      readonly lines: readonly StoreOfferLine[];
      /** The name of the store the list is filtered to, when the answer says it. */
      readonly storeName?: string;
    }
  | { readonly kind: 'failed'; readonly filter: OffersFilter };

/** The offers of one store, for its page: its lines and the first products that cost less. */
export interface StoreOffers {
  readonly lines: readonly StoreOfferLine[];
  readonly items: readonly ShelfCard[];
  readonly hasMore: boolean;
}

/**
 * One chunk of the products from an offers answer; a body that is no list (no `items` list, no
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

/**
 * The facets with the choice the list is filtered by, also when nothing is under it: a buyer always
 * sees what is filtered, first in the row so that a phone does not fold it away. `named` is what the site calls a choice; one it has no name for is left out.
 */
export function withCurrentChoices(
  facets: OffersFacets,
  filter: OffersFilter,
  named: { readonly category?: string | undefined; readonly area?: string | undefined },
): OffersFacets {
  const added = (choices: readonly OffersChoice[], value?: string, name?: string) =>
    value === undefined || name === undefined || choices.some((one) => one.value === value)
      ? choices
      : [{ value, name, count: 0 }, ...choices];
  return {
    categories: added(facets.categories, filter.category, named.category),
    areas: added(facets.areas, filter.area, named.area),
  };
}

/**
 * The choices of the filters from an offers answer, in its order. A category the site's tree does
 * not know has no address, so it is left out; an area without a name takes the site's own.
 */
export function offersFacetsOf(
  body: unknown,
  categories: readonly { readonly id: string; readonly code: string; readonly name: string }[],
  areaName: (code: string) => string,
): OffersFacets {
  const facets = isObject(body) && isObject(body.facets) ? body.facets : {};
  const rows = (value: unknown) =>
    (Array.isArray(value) ? (value as unknown[]) : []).flatMap((row) =>
      isObject(row) && typeof row.count === 'number' && Number.isSafeInteger(row.count)
        ? [{ ...row, count: row.count }]
        : [],
    ) as (Record<string, unknown> & { readonly count: number })[];
  const known = new Map(categories.map((category) => [category.id, category]));
  return {
    categories: rows(facets.categories).flatMap(({ id, count }) => {
      const category = typeof id === 'string' ? known.get(id) : undefined;
      return category === undefined ? [] : [{ value: category.code, name: category.name, count }];
    }),
    areas: rows(facets.areas).flatMap(({ code, name, count }) =>
      typeof code === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(code)
        ? [{ value: code, name: textOf(name, 120) ?? areaName(code), count }]
        : [],
    ),
  };
}
