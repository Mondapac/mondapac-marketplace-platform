// The admin product list (catalog design 9.2b, GET catalog/admin/products): the answer, the query
// and the per-viewer column choice. Ids, codes and names only; the API sends no price and no stock.

import { MAX_PAGED_ROWS } from '@mondapac/ui';

export const VIEW_PERMISSION = 'catalog.product.view';

export const VIEWS = ['active', 'all', 'inactive'] as const;
export type View = (typeof VIEWS)[number];

/**
 * The statuses a listed product can have (never `draft` or `discarded`). `paused` is a published
 * product an admin paused (catalog design 4.1a): the Inactive tab holds it.
 */
export const STATUSES = [
  'published',
  'paused',
  'unpublished',
  'withdrawn',
  'retired',
  'matched',
] as const;
export type Status = (typeof STATUSES)[number];

export const SCOPES = ['PLATFORM', 'SELLER'] as const;
export type Scope = (typeof SCOPES)[number];

export const SORTS = ['name', 'updated', 'created'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';

export const PAGE_SIZE = 25;
export const SEARCH_MAX = 100;

/** `not-set`: the category gives no tax category. */
export type TaxCheck = 'same' | 'differs' | 'accepted' | 'not-set';
export interface ProductTax {
  readonly taxCategoryCode: string;
  readonly categoryTaxCode: string | null;
  readonly check: TaxCheck;
}

export interface ProductRow {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly primaryImageId: string | null;
  readonly scope: Scope;
  readonly ownerSellerId: string | null;
  readonly ownerStoreName: string | null;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly typeCode: string;
  readonly status: Status;
  readonly offerCount: number;
  /**
   * The tax category of a published product against the one its category gives; null for another
   * product, absent from an API that does not know it yet.
   */
  readonly tax?: ProductTax | null;
  /** The tags of the shown version, in order, named in the Market default language. */
  readonly topics?: readonly {
    readonly id: string;
    readonly status: 'active' | 'archived';
    readonly name: string | null;
    readonly slug: string;
  }[];
  readonly updatedAt: string;
  readonly createdAt: string;
  /** The row actions this admin may run: `open`, `edit`, `pause`, `resume`, `delete` (server-computed). */
  readonly actions?: readonly string[];
}

export interface ViewCounts {
  readonly active: number;
  readonly all: number;
  readonly inactive: number;
}

export interface ProductsPage {
  readonly items: readonly ProductRow[];
  /** Over all pages; null when the Market's List paging is Previous and next. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  /** The Market's "List paging" setting; Previous and next when the answer does not say. */
  readonly paging?: ListPagingMode;
  readonly hasNext?: boolean;
  /** Per tab; null in Previous and next mode. */
  readonly counts: ViewCounts | null;
}

export type ListPagingMode = 'pages' | 'prev-next';

export const PAGE_SIZES = [25, 50, 100] as const;
/** The rows past which the API refuses a page. */
export const MAX_LIST_ROWS = MAX_PAGED_ROWS;

/** The categories of GET catalog/categories (public tree, depth first). */
export interface CategoryTree {
  readonly categories: readonly {
    readonly id: string;
    readonly name: string;
    readonly depth: number;
  }[];
}

/**
 * The photo condition (photo studio 3d): `needs-attention` is the published products whose shop
 * photos carry a quality warning, the list the Work queue row «Photo needs attention» opens.
 */
export const PHOTO_FILTERS = ['needs-attention'] as const;
export type PhotoFilter = (typeof PHOTO_FILTERS)[number];

/**
 * The tax condition (tax section PR 1.5): published products whose tax category is not the one
 * their category gives, and the ones an admin accepted as different.
 */
export const TAX_FILTERS = ['differs', 'accepted'] as const;
export type TaxFilter = (typeof TAX_FILTERS)[number];

/** Products without a brand: none was typed, or the typed name is not linked to one. */
export const BRAND_STATES = ['none', 'unlinked'] as const;
export type BrandState = (typeof BRAND_STATES)[number];

/** The conditions of the filter panel: each field is set at most once ("match all"). */
export interface Filters {
  readonly status?: Status;
  readonly scope?: Scope;
  readonly categoryId?: string;
  readonly photo?: PhotoFilter;
  readonly tax?: TaxFilter;
  /** The one brand condition is one of these three (brands upgrade 4.1): a linked brand, */
  readonly brandId?: string;
  /** no brand at all or a typed name without one, */
  readonly brandState?: BrandState;
  /** or one unlinked name, by the `nameKey` of its row in Unlinked names. */
  readonly brandTextKey?: string;
}
export const FILTER_FIELDS = [
  'status',
  'scope',
  'categoryId',
  'photo',
  'tax',
  'brandId',
  'brandState',
  'brandTextKey',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The key of an unlinked name: letters and digits only, as the API makes it. */
const NAME_KEY = /^[\p{L}\p{N}]{1,480}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The filters a link to the page names (`/catalog/products?photo=needs-attention`, the Work queue's
 * row): only known fields with a value the list takes; anything else is left out, never refused.
 */
export function filtersFromLink(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
): Filters {
  const one = (name: string): string | undefined => {
    const value = params[name];
    return typeof value === 'string' ? value : undefined;
  };
  const pick = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const value = one(name);
    return allowed.find((candidate) => candidate === value);
  };
  const status = pick('status', STATUSES);
  const scope = pick('scope', SCOPES);
  const categoryId = one('categoryId');
  const photo = pick('photo', PHOTO_FILTERS);
  const tax = pick('tax', TAX_FILTERS);
  const brandId = one('brandId');
  const brandTextKey = one('brandTextKey');
  const brandState = pick('brandState', BRAND_STATES);
  return {
    ...(status === undefined ? {} : { status }),
    ...(scope === undefined ? {} : { scope }),
    ...(categoryId !== undefined && UUID.test(categoryId) ? { categoryId } : {}),
    ...(photo === undefined ? {} : { photo }),
    ...(tax === undefined ? {} : { tax }),
    // One brand condition at most: the API refuses two.
    ...(brandId !== undefined && UUID.test(brandId)
      ? { brandId }
      : brandTextKey !== undefined && NAME_KEY.test(brandTextKey)
        ? { brandTextKey }
        : brandState === undefined
          ? {}
          : { brandState }),
  };
}

/** The brand name (or the name as typed) a link from the brand pages carries for the filter chip (plain text, 120 at most). */
export function brandNameFromLink(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
): string | null {
  const value = params['brandName'];
  // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
  return typeof value === 'string' && /^[^\u0000-\u001f\u007f]{1,120}$/u.test(value) ? value : null;
}

export interface Query {
  readonly view: View;
  readonly q: string;
  readonly filters: Filters;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly page: number;
  readonly pageSize: number;
}

export const DEFAULT_QUERY: Query = {
  view: 'active',
  q: '',
  filters: {},
  sort: 'updated',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZE,
};

/** The natural first direction of a sort: names read A to Z, dates newest first. */
export const defaultDirection = (sort: Sort): Direction => (sort === 'name' ? 'asc' : 'desc');

/** The message key of a direction: `name.first` is A to Z, `date.first` newest first. */
export const orderKey = (sort: Sort, direction: Direction): string =>
  `${sort === 'name' ? 'name' : 'date'}.${direction === defaultDirection(sort) ? 'first' : 'second'}`;

export function queryString(query: Query): string {
  const params = new URLSearchParams({
    view: query.view,
    sort: query.sort,
    direction: query.direction,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.q.trim() !== '') params.set('q', query.q.trim());
  for (const field of FILTER_FIELDS) {
    const value = query.filters[field];
    if (value !== undefined) params.set(field, value);
  }
  return params.toString();
}

/** The keys that gate the Bulk action menu (catalog design 8.1); Export needs only the view key. */
export const PAUSE_PERMISSION = 'catalog.product.pause';
export const DELETE_PERMISSION = 'catalog.product.delete';
export const RETIRE_PERMISSION = 'catalog.platform-product.retire';

/** Accepting that a product's tax differs from its category, as on the review page. */
export const ACCEPT_TAX_PERMISSION = 'catalog.product.approve';

/** Correcting the tax category of sellers' products; also the action its two-step code is for. */
export const CORRECT_TAX_PERMISSION = 'catalog.tax-category.override';

/** The most products one request names by id; more is chosen with "Select all in this filter". */
export const BULK_MAX_IDS = 200;

/** The filters that are set, as the bulk selector and the export take them. */
export const definedFilters = (filters: Filters): Filters =>
  Object.fromEntries(
    FILTER_FIELDS.flatMap((field) =>
      filters[field] === undefined ? [] : [[field, filters[field]]],
    ),
  );

export function filterCount(filters: Filters): number {
  return FILTER_FIELDS.filter((field) => filters[field] !== undefined).length;
}

/** The columns after the four that are always shown (image, title, status, category). */
export const OPTIONAL_COLUMNS = [
  'code',
  'offers',
  'updated',
  'type',
  'scope',
  'seller',
  'created',
  'tags',
  'tax',
  'tax-check',
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const isOptionalColumn = (value: unknown): value is OptionalColumn =>
  typeof value === 'string' && (OPTIONAL_COLUMNS as readonly string[]).includes(value);

/** The saved columns, in order: unknown and repeated ids are dropped. */
export function cleanColumns(saved: readonly unknown[] | undefined): readonly OptionalColumn[] {
  const seen = new Set<OptionalColumn>();
  for (const id of saved ?? []) if (isOptionalColumn(id)) seen.add(id);
  return [...seen];
}

/** Nothing extra by default: image, title, status and main category (owner, design round 1). */
export const DEFAULT_COLUMNS: readonly OptionalColumn[] = [];
