import 'server-only';
import {
  UUID,
  findInTree,
  categoryOf,
  readOnce,
  trailOf,
  countsOf,
  treeOf,
  type TreeRow,
} from './category-tree.ts';
import { categoryPictureUrl } from './category-picture.ts';
import { departmentsOf } from './departments.ts';
import { liveParams, type LiveFilters } from '../catalog/live-filters.ts';
import { isObject, searchCardOf } from './home-source.ts';
import { categoriesPath, languageCodeOf } from './language-query.ts';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { WALK_CHUNK, walkPage } from './product-walk.ts';

export { searchCardOf };
import { MAX_FOOD_NAME } from '../account/food-vocabulary.ts';
import type { ApiRead } from './api.ts';
import type { PhotoUrl } from './photos.ts';
import type { Category, ShelfCard } from './types.ts';

// The category and search pages' reads with the API on: `GET catalog/categories` to turn the URL's
// slug into the platform category id and `GET search/products` for the products. Every answer is
// checked here before it becomes a card (./home-source.ts `cardsOf`). Each function answers
// undefined while API_BASE_URL is empty, so ./catalog.ts keeps its sample. An outage throws: the
// page shows its error state rather than an empty list that says nothing matches.
//
// The route carries the attribute filters with their counts and, per item, the lowest price of the
// matching in-stock variants and the variant a filter chose (variants V8). It carries no seller
// name, total or sort, so the pager has `hasMore` only. What it cannot do is not faked here;
// ./catalog.ts and the pages leave those parts out.

export type Reader = (path: string) => Promise<ApiRead<unknown>>;

/** The API's refusal or silence about a read the page cannot render without. */
export class ListingReadFailed extends Error {
  constructor(what: string) {
    super(`the ${what} read failed`);
  }
}

/** The live tree's rows; undefined with the API off; throws when the tree cannot be read. */
async function treeRows(
  read: Reader,
  language: string | undefined,
): Promise<TreeRow[] | undefined> {
  const answer = await read(categoriesPath(language));
  if (answer.kind === 'off') return undefined;
  const rows = answer.kind === 'ok' ? treeOf(answer.body) : null;
  if (rows === null) throw new ListingReadFailed('category tree');
  return rows;
}

/** A category of the URL (`/c/<code>/<sub>`) from the live tree. */
export interface CategoryScope {
  readonly category: Category;
  readonly child?: { readonly code: string; readonly name: string };
}

/**
 * The category (and subcategory) a URL names: undefined with the API off, null when the tree has
 * no such slug (the page is a 404), else the category with its direct children as chips.
 */
export async function liveCategory(
  code: string,
  sub?: string,
  read: Reader = readOnce,
  /** The buyer's language: names and the short description come in it, else in English. */
  language?: string,
  /** Where the category's picture is served from. */
  mediaOrigin: string | null = null,
): Promise<CategoryScope | null | undefined> {
  const rows = await treeRows(read, language);
  if (rows === undefined) return undefined;
  const found = findInTree(rows, code, sub);
  if (found === undefined) return null;
  const trail = trailOf(rows, found.node);
  const { shortDescription, seo, hasLiveProducts } = found.node;
  const counts = countsOf(rows, found.node);
  const picture = categoryPictureUrl(found.node.picturePath, mediaOrigin);
  return {
    category: {
      ...categoryOf(rows, found.node),
      ...(picture === undefined ? {} : { picture }),
      page: {
        trail: trail.map((r) => ({ code: r.slug, name: r.name })),
        depth: trail.length,
        ...(shortDescription === undefined ? {} : { shortDescription }),
        ...(seo === undefined ? {} : { seo }),
        ...(hasLiveProducts === undefined ? {} : { hasLiveProducts }),
        ...(counts === undefined
          ? {}
          : { childCounts: counts.children, directCount: counts.direct }),
      },
    },
    ...(found.child === undefined
      ? {}
      : { child: { code: found.child.slug, name: found.child.name } }),
  };
}

export interface LiveQuery {
  readonly q?: string;
  readonly category?: string;
  readonly subcategory?: string;
  /** Only the products on the category itself ("Other {name}", categories C6). */
  readonly direct?: boolean;
  /** Attribute and price filters, in the API's words. */
  readonly filters?: LiveFilters;
  /** The API's `sort`; absent is its default (relevance). */
  readonly sort?: 'top-rated';
  readonly page: number;
  readonly pageSize: number;
  /** The buyer's language: the tree the rest of the page reads, and the names of the filters. */
  readonly language?: string | undefined;
}

/** One option of a live filter, as the API counts it. */
export interface LiveFilterOption {
  readonly code: string;
  readonly label: string;
  /** Products this option would show; null when the API did not count it. */
  readonly count: number | null;
  readonly selected: boolean;
}

/** A filter the API offers for the listing: a choice of options or a yes switch. */
export interface LiveFilterGroup {
  readonly code: string;
  readonly name: string;
  readonly kind: 'choice' | 'toggle';
  readonly options: readonly LiveFilterOption[];
}

/** The variant a GTIN query names exactly: the search page opens it. */
export interface ExactMatch {
  readonly productId: string;
  readonly variantId: string;
}

export interface LivePage {
  readonly items: readonly ShelfCard[];
  readonly hasMore: boolean;
  /** The filters of the listing with their counts (never ranges: the page has no control for one). */
  readonly filters: readonly LiveFilterGroup[];
  /** Present when the query was the GTIN of a published variant (in stock or not). */
  readonly exactMatch?: ExactMatch;
}

const CODE = /^[a-z0-9][a-z0-9_-]{0,79}$/u;

/** The API's `filters`: well-formed choice and toggle groups; anything else is dropped. */
export function liveFilterGroupsOf(value: unknown): LiveFilterGroup[] {
  if (!Array.isArray(value)) return [];
  const groups: LiveFilterGroup[] = [];
  for (const raw of value as unknown[]) {
    if (!isObject(raw) || typeof raw.code !== 'string' || !CODE.test(raw.code)) continue;
    if (raw.kind !== 'choice' && raw.kind !== 'toggle') continue;
    if (typeof raw.name !== 'string' || raw.name.trim() === '' || !Array.isArray(raw.options))
      continue;
    const options: LiveFilterOption[] = [];
    for (const o of raw.options as unknown[]) {
      if (!isObject(o) || typeof o.code !== 'string' || !CODE.test(o.code)) continue;
      if (typeof o.label !== 'string' || o.label.trim() === '') continue;
      const count =
        typeof o.count === 'number' && Number.isSafeInteger(o.count) && o.count >= 0
          ? o.count
          : null;
      options.push({
        code: o.code,
        label: o.label.slice(0, MAX_FOOD_NAME),
        count,
        selected: o.selected === true,
      });
    }
    if (options.length > 0)
      groups.push({ code: raw.code, name: raw.name.slice(0, 120), kind: raw.kind, options });
  }
  return groups;
}

function exactMatchOf(value: unknown): ExactMatch | undefined {
  if (!isObject(value)) return undefined;
  const { productId, variantId } = value;
  return typeof productId === 'string' &&
    UUID.test(productId) &&
    typeof variantId === 'string' &&
    UUID.test(variantId)
    ? { productId, variantId }
    : undefined;
}

/**
 * One page of `GET search/products`. A category slug the tree does not know matches nothing (the
 * pages resolve their slug first, so this is a stale link). A bad body is a failed read; a bad
 * item is dropped and a product that two offers carry shows once.
 */
export async function liveProducts(
  query: LiveQuery,
  read: Reader = readOnce,
  photo: PhotoUrl | null = null,
  allImages = false,
): Promise<LivePage | undefined> {
  const rows = await treeRows(read, query.language);
  if (rows === undefined) return undefined;
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set('q', query.q);
  if (query.category !== undefined) {
    const found = findInTree(rows, query.category, query.subcategory);
    if (found === undefined) return { items: [], hasMore: false, filters: [] };
    params.set('category', (found.child ?? found.node).id);
    if (query.direct === true) params.set('direct', 'true');
  }
  for (const [key, value] of liveParams(query.filters ?? { choices: [], price: null }))
    params.append(key, value);
  if (query.sort !== undefined) params.set('sort', query.sort);
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  const language = languageCodeOf(query.language ?? DEFAULT_LOCALE);
  if (language !== null) params.set('language', language);
  const answer = await read(`search/products?${params.toString()}`);
  if (answer.kind === 'off') return undefined;
  const body = answer.kind === 'ok' ? answer.body : null;
  if (!isObject(body) || !Array.isArray(body.items) || typeof body.hasMore !== 'boolean')
    throw new ListingReadFailed('product search');
  // The card links to `/p/<productId>`: an item whose id is not a UUID is dropped here, before
  // it can become a link.
  const items = (body.items as unknown[]).filter(
    (item) => isObject(item) && typeof item.productId === 'string' && UUID.test(item.productId),
  );
  const slugs = departmentsOf(rows);
  const seen = new Set<string>();
  const cards: ShelfCard[] = [];
  for (const item of items) {
    const card = searchCardOf(item, slugs, photo, allImages);
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  const exactMatch = exactMatchOf(body.exactMatch);
  return {
    items: cards,
    hasMore: body.hasMore,
    filters: liveFilterGroupsOf(body.filters),
    ...(exactMatch === undefined ? {} : { exactMatch }),
  };
}

/**
 * One page of `pageSize` cards of a listing, full unless the list ends (see {@link walkPage}). The
 * filters and the GTIN match come from the first read.
 */
export async function liveProductsFilled(
  query: LiveQuery,
  read: Reader = readOnce,
  photo: PhotoUrl | null = null,
): Promise<LivePage | undefined> {
  let first: LivePage | undefined;
  let off = false;
  // The walk makes several reads of one listing: the category tree is read once.
  let tree: Promise<ApiRead<unknown>> | undefined;
  const treePath = categoriesPath(query.language);
  const walkRead: Reader = (path) => (path === treePath ? (tree ??= read(path)) : read(path));
  const walked = await walkPage(
    async (n) => {
      const chunk = await liveProducts(
        { ...query, page: n, pageSize: WALK_CHUNK },
        walkRead,
        photo,
      );
      if (chunk === undefined) {
        off = true;
        return undefined;
      }
      if (n === 1) first = chunk;
      return { cards: chunk.items, hasMore: chunk.hasMore };
    },
    query.page,
    query.pageSize,
  );
  if (off || walked === undefined || first === undefined) return undefined;
  const { exactMatch, filters } = first;
  return {
    items: walked.items,
    hasMore: walked.hasMore,
    filters,
    ...(exactMatch === undefined ? {} : { exactMatch }),
  };
}
