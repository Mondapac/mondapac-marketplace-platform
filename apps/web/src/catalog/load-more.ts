'use server';

import type { ProductPage } from '../storefront/catalog.ts';
import { findProducts } from '../storefront/catalog.ts';
import {
  loadMoreBrandProducts,
  loadMoreOffers,
  loadMoreStoreProducts,
} from '../storefront/source.ts';
import { offersFilterOf } from '../offers/offers-filter.ts';
import { liveFiltersOf } from './live-filters.ts';
import { listingStateOf } from './listing-state.ts';
import { isListingPageSize, maxThroughOf } from './listing-settings.ts';
import { loadListingSettings } from './listing-settings-source.ts';

// The server action behind a phone listing's "Load more": the next page of the same listing.
// What the browser sends is input: the scope is length-checked, the filters and sort are read
// back through the listing's own URL parser, and the page is bounded.

export interface LoadMoreRequest {
  readonly scope: {
    readonly q?: string;
    readonly category?: string;
    readonly subcategory?: string;
    /** Only the products on the category itself ("Other {name}"). */
    readonly direct?: boolean;
    /** The full list of a brand (`/brands/<slug>?all=1`), by the brand's slug. */
    readonly brand?: string;
    /** The Products tab of a store (`/s/<slug>`), by the store's slug. */
    readonly store?: string;
    /** The Offers page (`/offers`). */
    readonly offers?: boolean;
  };
  /** The listing's query string (filters and sort), as `listingHref` writes it on its address. */
  readonly query: string;
  readonly page: number;
  /** The listing's products per load, as the page was rendered with it. */
  readonly pageSize: number;
}

const WORDS = /^\P{Cc}{1,100}$/u;
const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

export async function loadMoreProducts(raw: unknown): Promise<ProductPage | null> {
  if (typeof raw !== 'object' || raw === null) return null;
  const { scope, query, page, pageSize } = raw as Partial<LoadMoreRequest>;
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 2 || page > 100) return null;
  if (!isListingPageSize(pageSize)) return null;
  // The page is bounded by the setting's cap, read now, so a hand-made request cannot ask for more.
  const settings = await loadListingSettings();
  if (page > maxThroughOf({ ...settings, pageSize })) return null;
  if (
    typeof query !== 'string' ||
    query.length > 2000 ||
    typeof scope !== 'object' ||
    scope === null
  )
    return null;
  const { q, category, subcategory, direct, brand, store, offers } = scope;
  // The brand, store and offers lists have no search words or category here: one scope only.
  const named = [brand !== undefined, store !== undefined, offers !== undefined];
  if (named.some(Boolean)) {
    const others = [q, category, subcategory, direct];
    if (named.filter(Boolean).length > 1 || others.some((value) => value !== undefined))
      return null;
    if (brand !== undefined)
      return typeof brand === 'string' ? loadMoreBrandProducts(brand, page, pageSize) : null;
    if (store !== undefined)
      return typeof store === 'string' ? loadMoreStoreProducts(store, page, pageSize) : null;
    if (offers !== true) return null;
    // The page's own filters are read back through its address parser.
    const filter = offersFilterOf(Object.fromEntries(new URLSearchParams(query)));
    return loadMoreOffers(page, pageSize, filter);
  }
  if (direct !== undefined && (typeof direct !== 'boolean' || category === undefined)) return null;
  if (q !== undefined && (typeof q !== 'string' || !WORDS.test(q))) return null;
  for (const code of [category, subcategory])
    if (code !== undefined && (typeof code !== 'string' || !CODE.test(code))) return null;
  const params = new URLSearchParams(query);
  const record: Record<string, string | string[]> = Object.fromEntries(params);
  // `filter` comes once per attribute: all of them, not the last one.
  record.filter = params.getAll('filter');
  const state = listingStateOf(record);
  return findProducts({
    ...(q === undefined ? {} : { q }),
    ...(category === undefined ? {} : { category }),
    ...(subcategory === undefined ? {} : { subcategory }),
    ...(direct === true ? { direct } : {}),
    ...state,
    live: liveFiltersOf(record),
    page,
    pageSize,
  });
}
