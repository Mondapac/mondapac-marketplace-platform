// The filter, sort and "Show more" state of the sellers page. Like the product listing it lives in
// the URL query, so a filtered list can be shared; every change of a filter or the sort goes back
// to the first 12 stores.

/** In the design's order of the Sort select. */
export const SELLER_SORTS = [
  'recommended',
  'popular',
  'nearest',
  'top-rated',
  'lowest-minimum',
  'newest',
  'name',
] as const;
export type SellerSort = (typeof SELLER_SORTS)[number];
/** The order of the plain page (john's choice, 22 Dec 2026). */
export const DEFAULT_SELLER_SORT: SellerSort = 'recommended';

/** The radii of the Distance filter, in kilometres. */
export const DISTANCES = [5, 10, 20] as const;
export type Distance = (typeof DISTANCES)[number];

export interface SellerFilters {
  readonly newSellers: boolean;
  readonly sameDay: boolean;
  /** Only stores rated 4 stars and up (offered only while seller ratings are on). */
  readonly topRated: boolean;
  /** Only stores with free delivery now (offered only while the Market gives it). */
  readonly freeDelivery: boolean;
  /** Only stores with a special price or an offer now. */
  readonly offers: boolean;
  /** Only stores open now (offered only while the Market uses store hours). */
  readonly openNow: boolean;
  /** Only the stores the signed-in buyer follows; a visitor is asked to sign in instead. */
  readonly following: boolean;
  /** Certification type codes; a store needs every one. */
  readonly certifications: readonly string[];
  /** Category codes; a store needs any one. */
  readonly categories: readonly string[];
  /** Minimum-order bucket ids; a store needs to fit any one. */
  readonly minimums: readonly string[];
  /** Delivery methods besides same-day (`pickup`, `instant`, `scheduled`); a store needs any one. */
  readonly delivery: readonly string[];
  /** Only when the buyer's location is inside the delivery area. */
  readonly distance?: Distance;
}

export interface SellersState {
  readonly filters: SellerFilters;
  /** The text of the Search stores box, at least 2 characters; absent when there is none. */
  readonly search?: string;
  readonly sort: SellerSort;
  /** How many pages of 12 are shown ("Show more" adds one). */
  readonly page: number;
}

export type SellerFlag =
  'newSellers' | 'sameDay' | 'topRated' | 'freeDelivery' | 'offers' | 'openNow' | 'following';
export type SellerGroup = 'certifications' | 'categories' | 'minimums' | 'delivery';

export const NO_SELLER_FILTERS: SellerFilters = {
  newSellers: false,
  sameDay: false,
  certifications: [],
  categories: [],
  minimums: [],
  delivery: [],
  topRated: false,
  freeDelivery: false,
  offers: false,
  openNow: false,
  following: false,
};

const FLAG_KEYS: Readonly<Record<SellerFlag, string>> = {
  newSellers: 'new',
  sameDay: 'sameday',
  topRated: 'rating',
  freeDelivery: 'free',
  offers: 'offers',
  openNow: 'open',
  following: 'following',
};
const SEARCH_KEY = 'q';
const GROUP_KEYS: Readonly<Record<SellerGroup, string>> = {
  certifications: 'cert',
  categories: 'cat',
  minimums: 'min',
  delivery: 'deliv',
};
/** Every query parameter that makes the sellers list a filtered or re-ordered copy of its plain page. */
export const SELLERS_FILTER_PARAMS: readonly string[] = [
  ...Object.values(FLAG_KEYS),
  ...Object.values(GROUP_KEYS),
  SEARCH_KEY,
  'sort',
];
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const DELIVERY_IDS = ['pickup', 'instant', 'scheduled'];
const MAX_VALUES = 20;
const MAX_PAGE = 100;
/** The lengths the API takes for a store name text. */
export const SEARCH_LENGTH = { min: 2, max: 100 } as const;

type Query = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The ids of a comma-separated value: well-formed ids only, each once, at most 20. */
function idsOf(value: string | string[] | undefined): string[] {
  const ids = (first(value) ?? '').split(',').filter((id) => ID.test(id));
  return [...new Set(ids)].slice(0, MAX_VALUES).sort();
}

/** A typed text as the state holds it: spaces joined, cut at 100; none when under 2 characters. */
export function searchTextOf(typed: string): string | undefined {
  const joined = typed.replace(/[\p{Cc}\s]+/gu, ' ').trim();
  const text = [...joined].slice(0, SEARCH_LENGTH.max).join('').trim();
  return [...text].length < SEARCH_LENGTH.min ? undefined : text;
}

/**
 * The state of a query. Distance and the Nearest sort need a location inside the delivery area;
 * without one they are dropped, so moving the location away resets them.
 */
export function sellersStateOf(query: Query, locationInside: boolean): SellersState {
  const sortText = SELLER_SORTS.find((s) => s === first(query.sort)) ?? DEFAULT_SELLER_SORT;
  const sort = sortText === 'nearest' && !locationInside ? DEFAULT_SELLER_SORT : sortText;
  const distance = DISTANCES.find((d) => String(d) === first(query.km));
  const pageText = first(query.page);
  const search = searchTextOf(first(query[SEARCH_KEY]) ?? '');
  const page = pageText !== undefined && /^[0-9]{1,3}$/u.test(pageText) ? Number(pageText) : 1;
  return {
    filters: {
      newSellers: first(query[FLAG_KEYS.newSellers]) === '1',
      sameDay: first(query[FLAG_KEYS.sameDay]) === '1',
      certifications: idsOf(query[GROUP_KEYS.certifications]),
      categories: idsOf(query[GROUP_KEYS.categories]),
      minimums: idsOf(query[GROUP_KEYS.minimums]),
      delivery: idsOf(query[GROUP_KEYS.delivery]).filter((id) => DELIVERY_IDS.includes(id)),
      topRated: first(query[FLAG_KEYS.topRated]) === '1',
      freeDelivery: first(query[FLAG_KEYS.freeDelivery]) === '1',
      offers: first(query[FLAG_KEYS.offers]) === '1',
      openNow: first(query[FLAG_KEYS.openNow]) === '1',
      following: first(query[FLAG_KEYS.following]) === '1',
      ...(distance !== undefined && locationInside ? { distance } : {}),
    },
    ...(search === undefined ? {} : { search }),
    sort,
    page: page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** The page's URL for a state, with the query keys in one order and defaults left out. */
export function sellersHref(path: string, state: SellersState): string {
  const params = new URLSearchParams();
  const { filters } = state;
  if (state.search !== undefined) params.set(SEARCH_KEY, state.search);
  for (const flag of Object.keys(FLAG_KEYS) as SellerFlag[])
    if (filters[flag]) params.set(FLAG_KEYS[flag], '1');
  for (const group of Object.keys(GROUP_KEYS) as SellerGroup[])
    if (filters[group].length > 0)
      params.set(GROUP_KEYS[group], [...filters[group]].sort().join(','));
  if (filters.distance !== undefined) params.set('km', String(filters.distance));
  if (state.sort !== DEFAULT_SELLER_SORT) params.set('sort', state.sort);
  if (state.page > 1) params.set('page', String(state.page));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** The filters in use, without the Search stores text, which has its own box and chip. */
export function sellerFilterCount(filters: SellerFilters): number {
  return (
    Number(filters.newSellers) +
    Number(filters.sameDay) +
    Number(filters.topRated) +
    Number(filters.freeDelivery) +
    Number(filters.offers) +
    Number(filters.openNow) +
    Number(filters.following) +
    filters.delivery.length +
    filters.certifications.length +
    filters.categories.length +
    filters.minimums.length +
    Number(filters.distance !== undefined)
  );
}

/** The state with one filter flag set or cleared, back to the first 12. */
export function withSellerFlag(state: SellersState, flag: SellerFlag, on: boolean): SellersState {
  return { ...state, filters: { ...state.filters, [flag]: on }, page: 1 };
}

/** The state with one id added to or removed from a filter group, back to the first 12. */
export function withSellerValue(
  state: SellersState,
  group: SellerGroup,
  id: string,
  on: boolean,
): SellersState {
  const rest = state.filters[group].filter((v) => v !== id);
  return {
    ...state,
    filters: { ...state.filters, [group]: on ? [...rest, id].sort() : rest },
    page: 1,
  };
}

/** The state with a distance set, or cleared with `undefined`, back to the first 12. */
export function withDistance(state: SellersState, distance: Distance | undefined): SellersState {
  return { ...state, filters: withoutDistance(state.filters, distance), page: 1 };
}

/** The filters with the distance replaced, or left out with `undefined`. */
export function withoutDistance(filters: SellerFilters, distance?: Distance): SellerFilters {
  const rest: SellerFilters = {
    newSellers: filters.newSellers,
    sameDay: filters.sameDay,
    certifications: filters.certifications,
    categories: filters.categories,
    minimums: filters.minimums,
    delivery: filters.delivery,
    topRated: filters.topRated,
    freeDelivery: filters.freeDelivery,
    offers: filters.offers,
    openNow: filters.openNow,
    following: filters.following,
  };
  return distance === undefined ? rest : { ...rest, distance };
}

/** The state with the Search stores text set, or cleared with `undefined`, back to the first 12. */
export function withSellerSearch(state: SellersState, search: string | undefined): SellersState {
  const { filters, sort } = state;
  return { filters, ...(search === undefined ? {} : { search }), sort, page: 1 };
}

/** Whether anything narrows the list: a filter or a Search stores text. */
export const sellersNarrowed = (state: SellersState): boolean =>
  state.search !== undefined || sellerFilterCount(state.filters) > 0;

/** The whole list again: no filter and no Search stores text. */
export const withoutSellerNarrowing = (state: SellersState): SellersState =>
  withoutSellerFilters(withSellerSearch(state, undefined));

export function withoutSellerFilters(state: SellersState): SellersState {
  return { ...state, filters: NO_SELLER_FILTERS, page: 1 };
}

/** The state without "Open now"; the page shown stays. */
export const withoutOpenNow = (state: SellersState): SellersState =>
  state.filters.openNow ? { ...state, filters: { ...state.filters, openNow: false } } : state;

export function withSellerSort(state: SellersState, sort: SellerSort): SellersState {
  return { ...state, sort, page: 1 };
}

export function withSellersPage(state: SellersState, page: number): SellersState {
  return { ...state, page };
}
