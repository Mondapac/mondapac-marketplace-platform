import type { Id, Money, Temporal } from '@mondapac/shared-kernel';

// The buyer site's store directory (storefront sellers page filters, phases 1 and 3): which public stores
// match the buyer's filters, the count of every filter option and the order. Pure: the use case
// composes the stores from sellers, catalog, certification, shipping, reviews, ordering, promotions,
// pricing and the store read model, then hands them here. Market-neutral: no currency, country or activity is named in code.

/** The delivery methods a buyer can filter on, as the buyer site names them. */
export const DIRECTORY_DELIVERY_METHODS = ['pickup', 'instant', 'same-day', 'scheduled'] as const;
export type DirectoryDeliveryMethod = (typeof DIRECTORY_DELIVERY_METHODS)[number];

/** The orders of the directory, in the order a buyer sees them. */
export const DIRECTORY_SORTS = [
  'recommended',
  'popular',
  'top-rated',
  'lowest-minimum',
  'newest',
  'name',
] as const;
export type DirectorySort = (typeof DIRECTORY_SORTS)[number];
/** The order when none is asked (owner decision, 22 Dec 2026). */
export const DIRECTORY_DEFAULT_SORT: DirectorySort = 'recommended';

/** A store is "new" for this many days after its first approval. */
export const NEW_STORE_DAYS = 60;
/** The one rating threshold the filter offers: an average of 4.00 stars or more. */
export const RATING_FILTER_MIN = 4;
export const DIRECTORY_PAGE_SIZE = { default: 12, max: 48 } as const;
export const DIRECTORY_MAX_PAGE = 100;
/** At most this many values in one filter. */
export const DIRECTORY_MAX_VALUES = 20;
/** At most this many "up to" minimum-order buckets. */
export const MAX_MINIMUM_EDGES = 3;

/** A public buyer rating of a store: only when the store has the Market's minimum of ratings. */
export interface DirectoryRating {
  /** The average stars times 100 (460 is 4.6 stars). */
  readonly averageTimes100: number;
  /** Rated orders whose buyer was satisfied, in whole percent. */
  readonly satisfiedPercent: number;
  readonly count: number;
}

/** A stretch of open time in epoch milliseconds, `to` not included. */
export interface DirectoryOpenTime {
  readonly from: number;
  readonly to: number;
}

/** One store with everything the directory filters, counts and orders on. */
export interface DirectoryStore {
  readonly sellerId: Id<'Seller'>;
  readonly slug: string;
  readonly name: string;
  readonly serviceAreaCode: string;
  readonly serviceAreaName: string | null;
  readonly sellingSince: number;
  readonly firstApprovedAt: Temporal.Instant;
  /** `null`: no minimum; absent: cannot be told now. */
  readonly minimumOrder?: Money | null;
  readonly logo: { readonly id: string; readonly width: number; readonly height: number } | null;
  /** Main activity first; empty when catalog could not name them. */
  readonly activities: readonly { readonly code: string; readonly name: string }[];
  /** Types the seller holds a valid certificate of now; empty when certification could not answer. */
  readonly certifications: readonly { readonly code: string; readonly name: string }[];
  /** `null` when shipping could not answer: the store then matches no delivery filter. */
  readonly delivery: readonly DirectoryDeliveryMethod[] | null;
  /** `null` when ratings are off or the store has fewer than the Market minimum. */
  readonly rating: DirectoryRating | null;
  readonly productCount: number;
  /**
   * The goods amount from which the store's delivery is free now; `null`: no free delivery, or it
   * cannot be told.
   */
  readonly freeDeliveryOver: Money | null;
  /** Something of the store is on special, or has an offer any buyer gets, now. */
  readonly hasOffers: boolean;
  /**
   * How popular the store is with buyers: 0 (none, or it cannot be told) to 4, ordering's coarse
   * tier. Used to order stores only: never in an answer.
   */
  readonly popularity: number;
  /**
   * When the store is open around now, to filter only: never in an answer. Empty: closed, or it
   * cannot be told, and then the store is not shown as open.
   */
  readonly openTimes: readonly DirectoryOpenTime[];
}

export interface DirectoryFilters {
  readonly types: readonly string[];
  readonly certifications: readonly string[];
  readonly delivery: readonly DirectoryDeliveryMethod[];
  readonly minimums: readonly string[];
  readonly newStores: boolean;
  readonly ratingAtLeast: number | null;
  readonly freeDelivery: boolean;
  readonly offers: boolean;
  /** Only stores that are open at the instant of the request. */
  readonly openNow: boolean;
  /** The stores whose name matches the buyer's text; `null` without a text. Narrows every count. */
  readonly named: ReadonlySet<Id<'Seller'>> | null;
  /**
   * The stores the signed-in buyer follows; `null` in the public read (nothing personal is known,
   * and the answer then has no `following` count).
   */
  readonly followed: ReadonlySet<Id<'Seller'>> | null;
  /** Only the stores the buyer follows. */
  readonly following: boolean;
}

export interface DirectoryQuery {
  readonly filters: DirectoryFilters;
  readonly sort: DirectorySort;
  readonly page: number;
  readonly pageSize: number;
}

export interface MinimumBucket {
  /** `none`, or `le-<amount in minor units>`. */
  readonly id: string;
  /** Absent for `none`. */
  readonly max?: Money;
}

export interface DirectoryFacets {
  readonly types: readonly {
    readonly code: string;
    readonly name: string;
    readonly count: number;
  }[];
  readonly certifications: readonly {
    readonly code: string;
    readonly name: string;
    readonly count: number;
  }[];
  readonly delivery: readonly {
    readonly method: DirectoryDeliveryMethod;
    readonly count: number;
  }[];
  readonly minimums: readonly (MinimumBucket & { readonly count: number })[];
  readonly newStores: number;
  /** `null` while ratings are off in the Market. */
  readonly rating: { readonly min: number; readonly count: number } | null;
  /** `null` while the Market gives no free delivery. */
  readonly freeDelivery: number | null;
  readonly offers: number;
  /** `null` while the Market does not use store hours, or they cannot be read now. */
  readonly openNow: number | null;
  /** Stores the buyer follows; only in the signed-in buyer's own read. */
  readonly following?: number;
}

export interface DirectoryPage {
  readonly items: readonly (Omit<DirectoryStore, 'popularity' | 'hasOffers' | 'openTimes'> & {
    readonly newStore: boolean;
  })[];
  readonly total: number;
  readonly all: number;
  readonly page: number;
  readonly pageSize: number;
  readonly sorts: readonly DirectorySort[];
  readonly facets: DirectoryFacets;
}

const MS_PER_DAY = 86_400_000;
const BUCKET = /^(none|le-[0-9]{1,15})$/u;

export const isNewStore = (
  store: Pick<DirectoryStore, 'firstApprovedAt'>,
  now: Temporal.Instant,
): boolean =>
  now.epochMilliseconds - store.firstApprovedAt.epochMilliseconds < NEW_STORE_DAYS * MS_PER_DAY;

export const isOpenStore = (
  store: Pick<DirectoryStore, 'openTimes'>,
  now: Temporal.Instant,
): boolean => {
  const at = now.epochMilliseconds;
  return store.openTimes.some(({ from, to }) => from <= at && at < to);
};

export const isMinimumBucketId = (id: string): boolean => BUCKET.test(id);

/** Whether a store fits a bucket: `none` needs no minimum, `le-N` a minimum of at most N. */
function fitsBucket(store: DirectoryStore, id: string): boolean {
  if (store.minimumOrder === undefined) return false;
  if (id === 'none') return store.minimumOrder === null;
  const max = BigInt(id.slice(3));
  return store.minimumOrder === null || store.minimumOrder.amount <= max;
}

/**
 * The buckets of the minimum-order filter, from the stores' own minimums (currency-neutral): `none`
 * plus every distinct minimum when there are at most three, else the 25th, 50th and 75th
 * percentile values. A Market with no minimum anywhere offers `none` only.
 */
export function minimumBucketsOf(stores: readonly DirectoryStore[]): MinimumBucket[] {
  const amounts: bigint[] = [];
  let currency: string | null = null;
  for (const store of stores) {
    const minimum = store.minimumOrder;
    if (minimum === undefined || minimum === null) continue;
    if (currency === null) currency = minimum.currency;
    if (minimum.currency !== currency) continue;
    amounts.push(minimum.amount);
  }
  const distinct = [...new Set(amounts)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let edges = distinct;
  if (distinct.length > MAX_MINIMUM_EDGES) {
    const sorted = [...amounts].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const at = (share: number) =>
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
    edges = [...new Set([at(0.25), at(0.5), at(0.75)])];
  }
  const buckets: MinimumBucket[] = [{ id: 'none' }];
  if (currency === null) return buckets;
  for (const edge of edges) {
    buckets.push({ id: `le-${edge}`, max: { amount: edge, currency } });
  }
  return buckets;
}

type Group =
  | 'types'
  | 'certifications'
  | 'delivery'
  | 'minimums'
  | 'newStores'
  | 'rating'
  | 'freeDelivery'
  | 'offers'
  | 'openNow'
  | 'following';

/** The words of a name or a text, folded: no case, accent, joiner or apostrophe ("Ali's" is "alis"). */
const wordsOf = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}|\u200c|\u200d|['\u2018\u2019`]/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether a store name matches a typed text: every typed word starts a word of the name, so a name
 * still being typed ("afg hyp") finds its store. A text with no letter or digit matches nothing.
 */
export function storeNameMatcher(text: string): (name: string) => boolean {
  const typed = wordsOf(text);
  if (typed.length === 0) return () => false;
  return (name) => {
    const words = wordsOf(name);
    return typed.every((part) => words.some((word) => word.startsWith(part)));
  };
}

/** Whether a store passes every group of filters except `skip` (the disjunctive facet rule). */
function passes(
  store: DirectoryStore,
  filters: DirectoryFilters,
  now: Temporal.Instant,
  skip: Group | null,
): boolean {
  if (filters.named !== null && !filters.named.has(store.sellerId)) return false;
  if (skip !== 'following' && filters.following) {
    if (filters.followed === null || !filters.followed.has(store.sellerId)) return false;
  }
  if (skip !== 'types' && filters.types.length > 0) {
    if (!store.activities.some((a) => filters.types.includes(a.code))) return false;
  }
  if (skip !== 'certifications' && filters.certifications.length > 0) {
    const held = new Set(store.certifications.map((c) => c.code));
    if (!filters.certifications.every((code) => held.has(code))) return false;
  }
  if (skip !== 'delivery' && filters.delivery.length > 0) {
    if (store.delivery === null) return false;
    if (!store.delivery.some((m) => filters.delivery.includes(m))) return false;
  }
  if (skip !== 'minimums' && filters.minimums.length > 0) {
    if (!filters.minimums.some((id) => fitsBucket(store, id))) return false;
  }
  if (skip !== 'newStores' && filters.newStores && !isNewStore(store, now)) return false;
  if (skip !== 'freeDelivery' && filters.freeDelivery && store.freeDeliveryOver === null) {
    return false;
  }
  if (skip !== 'offers' && filters.offers && !store.hasOffers) return false;
  if (skip !== 'openNow' && filters.openNow && !isOpenStore(store, now)) return false;
  if (skip !== 'rating' && filters.ratingAtLeast !== null) {
    if (store.rating === null || store.rating.averageTimes100 < filters.ratingAtLeast * 100) {
      return false;
    }
  }
  return true;
}

/** The points a rating is worth in Recommended; a store with no public rating yet is neutral. */
const UNRATED_POINTS = 1;
function ratingPoints(rating: DirectoryRating | null): number {
  if (rating === null) return UNRATED_POINTS;
  if (rating.averageTimes100 >= 450) return 3;
  if (rating.averageTimes100 >= 400) return 2;
  return rating.averageTimes100 >= 300 ? 1 : 0;
}

/**
 * What Recommended orders by: the buyers' rating in coarse steps (0 to 3), ordering's popularity
 * tier (0 to 4) and one point for a new store, so new stores are seen before they have either.
 * Nothing paid is in it: a paid place would need its own "Sponsored" label.
 */
export const recommendedScore = (store: DirectoryStore, now: Temporal.Instant): number =>
  ratingPoints(store.rating) + store.popularity + (isNewStore(store, now) ? 1 : 0);

const byName = new Intl.Collator('und', { sensitivity: 'base', numeric: true });

function compareStores(
  sort: DirectorySort,
  now: Temporal.Instant,
): (a: DirectoryStore, b: DirectoryStore) => number {
  const bySlug = (a: DirectoryStore, b: DirectoryStore) =>
    a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  const nameThenSlug = (a: DirectoryStore, b: DirectoryStore) =>
    byName.compare(a.name, b.name) || bySlug(a, b);
  switch (sort) {
    case 'recommended':
      return (a, b) => recommendedScore(b, now) - recommendedScore(a, now) || nameThenSlug(a, b);
    case 'popular':
      // Stores of one tier go by name: a store's exact sales rank cannot be read from the list.
      return (a, b) => b.popularity - a.popularity || nameThenSlug(a, b);
    case 'newest':
      return (a, b) =>
        Math.sign(b.firstApprovedAt.epochMilliseconds - a.firstApprovedAt.epochMilliseconds) ||
        bySlug(a, b);
    case 'top-rated':
      // Rated stores first, best average first, then more ratings; unrated stores by name after.
      return (a, b) => {
        if (a.rating === null || b.rating === null) {
          return a.rating === b.rating ? nameThenSlug(a, b) : a.rating === null ? 1 : -1;
        }
        return (
          b.rating.averageTimes100 - a.rating.averageTimes100 ||
          b.rating.count - a.rating.count ||
          nameThenSlug(a, b)
        );
      };
    case 'lowest-minimum': {
      // No minimum first, then the smallest minimum; a minimum that cannot be told goes last.
      const rank = (s: DirectoryStore): bigint =>
        s.minimumOrder === undefined
          ? BigInt(Number.MAX_SAFE_INTEGER) * 1000n
          : s.minimumOrder === null
            ? -1n
            : s.minimumOrder.amount;
      return (a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        return ra < rb ? -1 : ra > rb ? 1 : nameThenSlug(a, b);
      };
    }
    default:
      return nameThenSlug;
  }
}

/** A store as answered: named field by field, so its popularity, offers and open times never leave. */
function listed(store: DirectoryStore, now: Temporal.Instant): DirectoryPage['items'][number] {
  return {
    sellerId: store.sellerId,
    slug: store.slug,
    name: store.name,
    serviceAreaCode: store.serviceAreaCode,
    serviceAreaName: store.serviceAreaName,
    sellingSince: store.sellingSince,
    firstApprovedAt: store.firstApprovedAt,
    ...(store.minimumOrder === undefined ? {} : { minimumOrder: store.minimumOrder }),
    logo: store.logo,
    activities: store.activities,
    certifications: store.certifications,
    delivery: store.delivery,
    rating: store.rating,
    productCount: store.productCount,
    freeDeliveryOver: store.freeDeliveryOver,
    newStore: isNewStore(store, now),
  };
}

/**
 * The page of the directory for a query: the matching stores in the sort's order (ties by slug,
 * so pages are stable), the matching count, every option of every group with its count under the
 * OTHER groups' filters (every option is listed, even at 0: the buyer site always shows them), and
 * the sorts on offer (`top-rated` only while ratings are on).
 */
export function directoryPage(
  stores: readonly DirectoryStore[],
  query: DirectoryQuery,
  now: Temporal.Instant,
  /** What the Market shows now: a group that is off has a `null` facet. */
  shown: {
    readonly ratings: boolean;
    readonly freeDelivery: boolean;
    readonly storeHours: boolean;
  },
): DirectoryPage {
  const { filters } = query;
  const matching = stores.filter((store) => passes(store, filters, now, null));
  const sorted = [...matching].sort(compareStores(query.sort, now));
  const start = (query.page - 1) * query.pageSize;
  const items = sorted.slice(start, start + query.pageSize).map((store) => listed(store, now));

  const under = (group: Group) => stores.filter((store) => passes(store, filters, now, group));
  const typeNames = new Map<string, string>();
  const certNames = new Map<string, string>();
  for (const store of stores) {
    for (const a of store.activities) if (!typeNames.has(a.code)) typeNames.set(a.code, a.name);
    for (const c of store.certifications) if (!certNames.has(c.code)) certNames.set(c.code, c.name);
  }
  const byCount = <T extends { readonly count: number; readonly name: string }>(a: T, b: T) =>
    b.count - a.count || byName.compare(a.name, b.name);

  const typePool = under('types');
  const types = [...typeNames].map(([code, name]) => ({
    code,
    name,
    count: typePool.filter((s) => s.activities.some((a) => a.code === code)).length,
  }));
  const certPool = under('certifications');
  const certifications = [...certNames].map(([code, name]) => ({
    code,
    name,
    count: certPool.filter((s) => s.certifications.some((c) => c.code === code)).length,
  }));
  const deliveryPool = under('delivery');
  const delivery = DIRECTORY_DELIVERY_METHODS.map((method) => ({
    method,
    count: deliveryPool.filter((s) => s.delivery !== null && s.delivery.includes(method)).length,
  }));
  const minimumPool = under('minimums');
  const minimums = minimumBucketsOf(stores).map((bucket) => ({
    ...bucket,
    count: minimumPool.filter((s) => fitsBucket(s, bucket.id)).length,
  }));
  const newStores = under('newStores').filter((s) => isNewStore(s, now)).length;
  const freeDelivery = shown.freeDelivery
    ? under('freeDelivery').filter((s) => s.freeDeliveryOver !== null).length
    : null;
  const openNow = shown.storeHours
    ? under('openNow').filter((s) => isOpenStore(s, now)).length
    : null;
  const offers = under('offers').filter((s) => s.hasOffers).length;
  const rating = shown.ratings
    ? {
        min: RATING_FILTER_MIN,
        count: under('rating').filter(
          (s) => s.rating !== null && s.rating.averageTimes100 >= RATING_FILTER_MIN * 100,
        ).length,
      }
    : null;
  const { followed } = filters;

  return {
    items,
    total: matching.length,
    all: stores.length,
    page: query.page,
    pageSize: query.pageSize,
    sorts: DIRECTORY_SORTS.filter((sort) => sort !== 'top-rated' || shown.ratings),
    facets: {
      types: types.sort(byCount),
      certifications: certifications.sort(byCount),
      delivery,
      minimums,
      newStores,
      rating,
      freeDelivery,
      offers,
      openNow,
      ...(followed === null
        ? {}
        : { following: under('following').filter((s) => followed.has(s.sellerId)).length }),
    },
  };
}
