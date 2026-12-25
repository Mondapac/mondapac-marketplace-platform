import 'server-only';
import { getLocale } from 'next-intl/server';
import {
  NO_FILTERS,
  activeFilterCount,
  type ListingFilters,
  type Sort,
} from '../catalog/listing-state.ts';
import { NO_SELLER_FILTERS } from '../sellers/sellers-state.ts';
import {
  SAMPLE_CERTIFICATION_NAMES,
  SAMPLE_LISTING_BANNERS,
  SAMPLE_PRICE_BANDS,
  SAMPLE_PRODUCTS,
  SAMPLE_SAME_DAY_SELLERS,
  SAMPLE_SUBCATEGORY,
  sampleSellerId,
} from './sample-catalog.ts';
import { storefrontApiConfig } from './config.ts';
import { TOP_RATED_SORT_SHOWN } from './features.ts';
import { liveFilterCount, type LiveFilters } from '../catalog/live-filters.ts';
import {
  liveCategory,
  liveProductsFilled,
  type CategoryScope,
  type ExactMatch,
  type LiveFilterGroup,
  type Reader,
} from './listing-source.ts';
import { photoUrls } from './photo-source.ts';
import { SAMPLE_CONTENT } from './sample-home.ts';
import { sampleSellers } from './sample-sellers.ts';
import type {
  BuyerLocation,
  Category,
  ListingBanner,
  PriceBand,
  ProductCard,
  SellerListing,
  ShelfCard,
} from './types.ts';

// The category and search pages' one read of products. It follows the contract of
// `GET /search/products` (q 2 to 100 characters, page 1 to 100, pageSize 1 to 48, `hasMore`
// instead of a total) and answers from the sample content until PR #401 and storefront
// package 2 are on main; only this file changes when the route is wired. Filters, sort, the
// total and the facet counts of the listing page are not in that route yet: the sample answers
// them so the approved design can be built, and the backend adds them as their own package.
//
// With API_BASE_URL set the reads below go to the API (./listing-source.ts) and never mix in the
// sample: what the route cannot do answers nothing. The route's own attribute and price filters
// (`live`, ../catalog/live-filters.ts) are sent; a sample filter in a shared URL matches nothing,
// the order is always the route's best match, there is no total, no promotion banner, no category
// counts and no store search. The pages leave those controls out (`listingIsLive`).

export const PAGE_SIZE = 24;
export const MAX_PAGE = 100;
export const QUERY_MIN = 2;
export const QUERY_MAX = 100;

export interface ProductQuery {
  /** Search words, already trimmed; absent to list a category. */
  readonly q?: string;
  /** Category code (the API takes the platform category id). */
  readonly category?: string;
  readonly subcategory?: string;
  /** Only products on the category itself, none of a subcategory's ("Other {name}"). */
  readonly direct?: boolean;
  readonly page: number;
  readonly pageSize?: number;
  /** Listing filters of the sample; not in the API. */
  readonly filters?: ListingFilters;
  /** Attribute and price filters of the API (A7, V8); the sample ignores them. */
  readonly live?: LiveFilters;
  /** Listing order; not in the API yet. */
  readonly sort?: Sort;
}

export interface ProductPage {
  /** Cards without a price when the source carries none (the API's search items). */
  readonly items: readonly ShelfCard[];
  readonly page: number;
  readonly pageSize: number;
  /** True when a later page has items; the API gives no total. */
  readonly hasMore: boolean;
  /** Number of matching products, when the source knows it (the listing's sample does). */
  readonly total?: number;
  /** The API's filters of the listing with their counts; absent on sample data. */
  readonly liveFilters?: readonly LiveFilterGroup[];
  /** The variant a GTIN query names exactly (the search page opens it); API only. */
  readonly exactMatch?: ExactMatch;
}

export type { ExactMatch, LiveFilterGroup };

/** One option of a filter group with the number of products it holds in the listing. */
export interface FacetOption {
  readonly id: string;
  readonly count: number;
}

/** What the filters of one listing can offer, counted within its category. */
export interface ListingFacets {
  readonly special: number;
  readonly sameDay: number;
  readonly lowStock: number;
  readonly certifications: readonly (FacetOption & { readonly name: string })[];
  readonly sellers: readonly (FacetOption & { readonly name: string })[];
  readonly prices: readonly (FacetOption & { readonly band: PriceBand })[];
}

/**
 * Cards per page of a category or search listing. The product grid has 2, 3, 4, 6 and 8 columns
 * by width (`.grid` in globals.css), so the page size is a multiple of all of them (24): a page
 * ends on a full row at every breakpoint and a short list fits without a second page.
 */
export const LISTING_PAGE_SIZE = 24;

/** True while the listing reads the API; false while API_BASE_URL is empty (sample data). */
export function listingIsLive(): boolean {
  return storefrontApiConfig() !== null;
}

/** What the filters of a listing offer when the source counts nothing. */
export const NO_FACETS: ListingFacets = {
  special: 0,
  sameDay: 0,
  lowStock: 0,
  certifications: [],
  sellers: [],
  prices: [],
};

export type { CategoryScope };

/**
 * The category (and its subcategory) a category URL names, or undefined for an unknown one (the
 * page is a 404). With the API on, from the live tree; otherwise the sample's.
 */
export async function resolveCategory(
  code: string,
  sub?: string,
): Promise<CategoryScope | undefined> {
  const live = await liveCategory(
    code,
    sub,
    undefined,
    await getLocale(),
    storefrontApiConfig()?.imageOrigin ?? null,
  );
  if (live !== undefined) return live ?? undefined;
  const category = SAMPLE_CONTENT.categories.find((c) => c.code === code);
  if (category === undefined) {
    // One segment names a category at any depth (categories C6): a sample subcategory's own slug.
    if (sub !== undefined) return undefined;
    const parent = SAMPLE_CONTENT.categories.find((c) => c.children.some((k) => k.code === code));
    const child = parent?.children.find((k) => k.code === code);
    return parent === undefined || child === undefined ? undefined : { category: parent, child };
  }
  if (sub === undefined) return { category };
  const child = category.children.find((c) => c.code === sub);
  return child === undefined ? undefined : { category, child };
}

/** The page number of a `?page=` value: a whole number from 1 to 100, otherwise 1. */
export function pageOf(value: string | string[] | undefined): number {
  const text = Array.isArray(value) ? value[0] : value;
  if (text === undefined || !/^[0-9]{1,3}$/u.test(text)) return 1;
  const page = Number(text);
  return page >= 1 && page <= MAX_PAGE ? page : 1;
}

/** The search words of a `?q=` value, trimmed and cut to the API's limit. */
export function queryOf(value: string | string[] | undefined): string {
  const text = (Array.isArray(value) ? value[0] : value) ?? '';
  return Array.from(text.trim().replace(/\s+/gu, ' ')).slice(0, QUERY_MAX).join('');
}

function inBand(product: ProductCard, band: PriceBand): boolean {
  const { amount, currency } = product.price;
  const fits = (bound: PriceBand['below'], test: (limit: number) => boolean) =>
    bound === undefined || (bound.currency === currency && test(bound.amount));
  return (
    fits(band.below, (limit) => amount < limit) &&
    fits(band.above, (limit) => amount > limit) &&
    fits(band.from, (limit) => amount >= limit) &&
    fits(band.to, (limit) => amount <= limit)
  );
}

const sameDay = (p: ProductCard) => SAMPLE_SAME_DAY_SELLERS.has(sampleSellerId(p) ?? '');
const certified = (p: ProductCard, type: string) => p.certifications.some((c) => c.type === type);

function matchesFilters(p: ProductCard, filters: ListingFilters): boolean {
  if (filters.special && p.wasPrice === undefined) return false;
  if (filters.sameDay && !sameDay(p)) return false;
  if (filters.lowStock && p.lowStock === undefined) return false;
  if (!filters.certifications.every((type) => certified(p, type))) return false;
  if (filters.sellers.length > 0 && !filters.sellers.includes(sampleSellerId(p) ?? ''))
    return false;
  const bands = SAMPLE_PRICE_BANDS.filter((b) => filters.prices.includes(b.id));
  if (filters.prices.length > 0 && !bands.some((b) => inBand(p, b))) return false;
  return true;
}

const discount = (p: ProductCard) => (p.wasPrice ? p.wasPrice.amount - p.price.amount : 0);

/** Sample orders; "best seller" puts the products that are selling out first. */
const ORDER: Readonly<Record<Sort, (a: ProductCard, b: ProductCard) => number>> = {
  recommended: () => 0,
  'top-rated': () => 0,
  'best-seller': (a, b) => Number(b.lowStock !== undefined) - Number(a.lowStock !== undefined),
  'price-asc': (a, b) => a.price.amount - b.price.amount,
  'price-desc': (a, b) => b.price.amount - a.price.amount,
  discount: (a, b) => discount(b) - discount(a),
  name: (a, b) => a.name.localeCompare(b.name),
};

function inScope(query: Pick<ProductQuery, 'q' | 'category' | 'subcategory' | 'direct'>) {
  const words = (query.q ?? '').toLowerCase().split(' ').filter(Boolean);
  return SAMPLE_PRODUCTS.filter(
    (p) =>
      (query.category === undefined || p.category === query.category) &&
      (query.subcategory === undefined || SAMPLE_SUBCATEGORY[p.id] === query.subcategory) &&
      (query.direct !== true || SAMPLE_SUBCATEGORY[p.id] === undefined) &&
      words.every((w) => `${p.name} ${p.sellerName} ${p.category}`.toLowerCase().includes(w)),
  );
}

/**
 * The category a search is narrowed to (`/search?category=<code>`). With the API on it is the
 * live tree's (the navigation may not list it); one the tree does not have (a stale link) is kept
 * under its code, so the search stays in it and finds nothing there (`findProducts` reads no
 * products for it) rather than running everywhere. Without the API an unknown code is dropped.
 */
export async function searchCategory(code: string | undefined): Promise<Category | undefined> {
  if (code === undefined || code === '') return undefined;
  const found = await resolveCategory(code);
  // A sample subcategory's slug alone is not a search scope (the sample search narrows by top level).
  if (found !== undefined && found.child === undefined) return found.category;
  if (!listingIsLive()) return undefined;
  const name = Array.from(code).slice(0, 40).join('');
  return { code, name, shortName: name, children: [] };
}

export async function findProducts(query: ProductQuery, read?: Reader): Promise<ProductPage> {
  const pageSize = query.pageSize ?? PAGE_SIZE;
  // A filter the route cannot apply matches nothing rather than seeming to hold for products
  // nobody checked; the sort is not sent (the route ranks), so every sort reads as best match.
  if (listingIsLive() && activeFilterCount(query.filters ?? NO_FILTERS) > 0)
    return { items: [], page: query.page, pageSize, hasMore: false };
  const [language, photo] = await Promise.all([getLocale(), photoUrls()]);
  const live = await liveProductsFilled(
    {
      ...(query.q === undefined ? {} : { q: query.q }),
      ...(query.category === undefined ? {} : { category: query.category }),
      ...(query.subcategory === undefined ? {} : { subcategory: query.subcategory }),
      ...(query.direct === true ? { direct: true } : {}),
      // Only the live search ever sends an order (the Market's rating boost must be on).
      ...(query.sort === 'top-rated' && TOP_RATED_SORT_SHOWN ? { sort: 'top-rated' as const } : {}),
      ...(query.live === undefined || liveFilterCount(query.live) === 0
        ? {}
        : { filters: query.live }),
      page: query.page,
      pageSize,
      language,
    },
    read,
    photo,
  );
  if (live !== undefined) {
    const { filters, ...rest } = live;
    return { ...rest, liveFilters: filters, page: query.page, pageSize };
  }
  const filters = query.filters ?? NO_FILTERS;
  const matches = inScope(query)
    .filter((p) => matchesFilters(p, filters))
    .sort(ORDER[query.sort ?? 'recommended']);
  const start = (query.page - 1) * pageSize;
  return Promise.resolve({
    items: matches.slice(start, start + pageSize),
    page: query.page,
    pageSize,
    hasMore: matches.length > start + pageSize,
    total: matches.length,
  });
}

/**
 * The filter options of a category listing or a search with their counts (not narrowed by other
 * filters).
 */
export async function listingFacets(
  query: Pick<ProductQuery, 'q' | 'category' | 'subcategory'>,
): Promise<ListingFacets> {
  if (listingIsLive()) return Promise.resolve(NO_FACETS);
  const products = inScope(query);
  const count = (test: (p: ProductCard) => boolean) => products.filter(test).length;
  return Promise.resolve({
    special: count((p) => p.wasPrice !== undefined),
    sameDay: count(sameDay),
    lowStock: count((p) => p.lowStock !== undefined),
    certifications: Object.entries(SAMPLE_CERTIFICATION_NAMES).map(([id, name]) => ({
      id,
      name,
      count: count((p) => certified(p, id)),
    })),
    sellers: [...SAMPLE_CONTENT.sellers]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ id: s.id, name: s.name, count: count((p) => sampleSellerId(p) === s.id) }))
      .filter((s) => s.count > 0),
    prices: SAMPLE_PRICE_BANDS.map((band) => ({
      id: band.id,
      band,
      count: count((p) => inBand(p, band)),
    })),
  });
}

/** The promotion banner of a category listing, if its content slot has one. */
export async function listingBanner(category: string): Promise<ListingBanner | undefined> {
  // Banners are admin content with no public read yet: none with the API on, never the sample's.
  if (listingIsLive()) return Promise.resolve(undefined);
  return Promise.resolve(SAMPLE_LISTING_BANNERS[category]);
}

/** A category that holds results of a search, with how many. */
export interface CategoryCount {
  readonly code: string;
  readonly count: number;
}

/** The categories of the products matching the search words, most results first. */
export async function searchCategories(q: string): Promise<readonly CategoryCount[]> {
  // The route counts nothing per category: no "In categories" with the API on.
  if (listingIsLive()) return Promise.resolve([]);
  const counts = new Map<string, number>();
  for (const p of inScope({ q })) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  return Promise.resolve(
    [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count),
  );
}

export interface StoreResults {
  readonly items: readonly SellerListing[];
  readonly location: BuyerLocation;
}

/**
 * The stores of a search: sellers with matching products (most matches first) and sellers whose
 * name matches. Store search is not in the API yet; the sample answers it so the Stores tab can
 * be built, and the backend adds it as its own package.
 */
export async function findStores(q: string): Promise<StoreResults> {
  // There is no store search route: no store is claimed to match with the API on.
  if (listingIsLive()) return Promise.resolve({ items: [], location: 'unknown' });
  const words = q.toLowerCase().split(' ').filter(Boolean);
  const matches = new Map<string, number>();
  for (const p of inScope({ q })) {
    const id = sampleSellerId(p);
    if (id !== undefined) matches.set(id, (matches.get(id) ?? 0) + 1);
  }
  const { items, location } = sampleSellers({
    filters: NO_SELLER_FILTERS,
    sort: 'name',
    limit: Number.MAX_SAFE_INTEGER,
  });
  const named = (s: SellerListing) => words.every((w) => s.name.toLowerCase().includes(w));
  return Promise.resolve({
    items: items
      .filter((s) => matches.has(s.id) || named(s))
      .sort((a, b) => (matches.get(b.id) ?? 0) - (matches.get(a.id) ?? 0)),
    location,
  });
}

/**
 * Whether a category listing holds no product: the one rule behind the page's noindex and the
 * sitemap's choice of categories, so the two can never disagree.
 */
export async function categoryIsEmpty(
  scope: { readonly category: string; readonly subcategory?: string },
  read?: Reader,
): Promise<boolean> {
  const all = await findProducts({ ...scope, page: 1, pageSize: 1 }, read);
  return (all.total ?? all.items.length) === 0;
}

/**
 * The number of products under each direct child of a category, for its filter chips (categories
 * C6). The sample counts them here; with the API on, the counts come with the live tree
 * (`Category.page.childCounts`), so this answers undefined.
 */
export function childCounts(
  category: string,
  children: readonly string[],
): ReadonlyMap<string, number> | undefined {
  if (listingIsLive()) return undefined;
  return new Map(
    children.map((code) => [code, inScope({ category, subcategory: code }).length] as const),
  );
}
