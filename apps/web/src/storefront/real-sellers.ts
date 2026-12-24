import { storeSources } from './picture-set.ts';
import type {
  Money,
  SellerFacets,
  SellerListing,
  SellerResults,
  SellerShop,
  StoreImage,
} from './types.ts';
import type { SellerSort } from '../sellers/sellers-state.ts';

// The API's public store answers (`GET sellers/stores`, `GET sellers/stores/:slug`) as the
// storefront's seller types. The body is untrusted: anything that is not the expected shape is
// refused whole, never shown in part. The API answers only what it holds today (name, area, year,
// minimum order, About text, logo, banner and certificate labels); every other field stays absent, and the pages leave
// its part out rather than show a value nobody gave (no "no certificates", no "0 products").

/** A logo or banner as the API names it: the id of the picture and its pixels at the large size. */
export interface PublicStoreImage {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

/** A store as the API answers it. */
export interface PublicStore {
  readonly slug: string;
  /**
   * The seller's id, for the Follow button. The API's public store read does not send it yet
   * (reported as a gap); it is kept when present and well shaped, and the page shows no Follow
   * button without it.
   */
  readonly sellerId?: string;
  readonly name: string;
  readonly serviceAreaCode: string;
  /** The area's name as the platform holds it; absent when the code names no area. */
  readonly serviceAreaName?: string | null;
  readonly sellingSince: number;
  /** null: no minimum. Absent: not known now, so no minimum line is shown. */
  readonly minimumOrder?: Money | null;
  /** The About text, plain: a store page only. null or absent: none written. */
  readonly about?: string | null;
  /** The current logo (the page and the list) and banner (the page only). */
  readonly logo?: PublicStoreImage | null;
  readonly banner?: PublicStoreImage | null;
  /**
   * The certification types it holds validly now (the page only). [] is none; null (could not be
   * read) and absent (an API without the field) are not known, so no Certificates tab is shown.
   */
  readonly certifications?: readonly PublicStoreCertification[] | null;
}

/** A certification type as the store read names it, in the language asked for. */
export interface PublicStoreCertification {
  readonly code: string;
  readonly name: string;
  readonly description: string | null;
}

export class StoreAnswerRefused extends Error {
  constructor(what: string) {
    super(`the API's store answer is not the expected shape: ${what}`);
  }
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CURRENCY = /^[A-Z]{3}$/;
const AMOUNT = /^[0-9]{1,15}$/;
const IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The API allows 2000 characters; a longer text is not what it sends, so it is refused whole. */
const ABOUT_MAX_UNITS = 8000;
const IMAGE_SIDE_MAX = 10000;
/** The registry allows 500 characters. */
const CERTIFICATION_TEXT_MAX = 2000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function moneyOf(value: unknown, what = 'minimumOrder'): Money | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) throw new StoreAnswerRefused(what);
  const { amount, currency } = value;
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) {
    throw new StoreAnswerRefused(`${what}.amount`);
  }
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) {
    throw new StoreAnswerRefused(`${what}.currency`);
  }
  return { amount: Number(amount), currency };
}

function imageOf(value: unknown, field: string): PublicStoreImage | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) throw new StoreAnswerRefused(field);
  const { id, width, height } = value;
  if (typeof id !== 'string' || !IMAGE_ID.test(id)) throw new StoreAnswerRefused(`${field}.id`);
  for (const side of [width, height]) {
    if (typeof side !== 'number' || !Number.isInteger(side) || side < 1 || side > IMAGE_SIDE_MAX) {
      throw new StoreAnswerRefused(`${field}.size`);
    }
  }
  return { id, width: width as number, height: height as number };
}

function aboutOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string' || value.length > ABOUT_MAX_UNITS) {
    throw new StoreAnswerRefused('about');
  }
  return value;
}

function certificationsOf(value: unknown): PublicStoreCertification[] | null | undefined {
  if (value === undefined || value === null) return value;
  return listOf(value, 'certifications').map((entry) => {
    const row = recordOf(entry, 'certifications');
    const description = row['description'] ?? null;
    if (
      description !== null &&
      (typeof description !== 'string' || description.length > CERTIFICATION_TEXT_MAX)
    ) {
      throw new StoreAnswerRefused('certifications.description');
    }
    return {
      code: codeOf(row['code'], 'certifications.code'),
      name: nameOf(row['name'], 'certifications.name'),
      description,
    };
  });
}

/** One store of the API's answer, checked field by field. */
export function publicStoreOf(value: unknown): PublicStore {
  if (!isRecord(value)) throw new StoreAnswerRefused('store');
  const { slug, name, serviceAreaCode, sellingSince } = value;
  if (typeof slug !== 'string' || slug.length > 50 || !SLUG.test(slug)) {
    throw new StoreAnswerRefused('slug');
  }
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    throw new StoreAnswerRefused('name');
  }
  if (typeof serviceAreaCode !== 'string' || !CODE.test(serviceAreaCode)) {
    throw new StoreAnswerRefused('serviceAreaCode');
  }
  if (
    typeof sellingSince !== 'number' ||
    !Number.isInteger(sellingSince) ||
    sellingSince < 2000 ||
    sellingSince > new Date().getUTCFullYear() + 1
  ) {
    throw new StoreAnswerRefused('sellingSince');
  }
  const rawId = value['sellerId'];
  if (rawId !== undefined && (typeof rawId !== 'string' || !IMAGE_ID.test(rawId))) {
    throw new StoreAnswerRefused('sellerId');
  }
  const areaName = value['serviceAreaName'];
  if (areaName !== undefined && areaName !== null) nameOf(areaName, 'serviceAreaName');
  const minimumOrder = moneyOf(value['minimumOrder']);
  const about = aboutOf(value['about']);
  const logo = imageOf(value['logo'], 'logo');
  const banner = imageOf(value['banner'], 'banner');
  const certifications = certificationsOf(value['certifications']);
  const store = {
    slug,
    ...(rawId === undefined ? {} : { sellerId: rawId }),
    name,
    serviceAreaCode,
    sellingSince,
    ...(typeof areaName === 'string' ? { serviceAreaName: areaName } : {}),
    ...(about === undefined ? {} : { about }),
    ...(logo === undefined ? {} : { logo }),
    ...(banner === undefined ? {} : { banner }),
    ...(certifications === undefined ? {} : { certifications }),
  };
  return minimumOrder === undefined ? store : { ...store, minimumOrder };
}

/**
 * Where the buyer site serves a store picture from: its own route, which asks the API
 * (`/s/<slug>/images/<id>/<size>`), so the browser never needs the API's address.
 */
export const storeImageSrc = (slug: string, id: string, size: 'small' | 'large'): string =>
  `/s/${slug}/images/${id}/${size}`;

function pictureOf(
  slug: string,
  image: PublicStoreImage | null | undefined,
  size: 'small' | 'large',
  pixels: { readonly width: number; readonly height: number } | undefined,
): StoreImage | undefined {
  if (image === null || image === undefined) return undefined;
  return {
    src: storeImageSrc(slug, image.id, size),
    width: pixels?.width ?? image.width,
    height: pixels?.height ?? image.height,
    sources: storeSources(storeImageSrc(slug, image.id, size)),
  };
}

/**
 * The small logo of one entry of the store list, for a tile; undefined without one. An answer that
 * is not a store picture costs only the picture (the tile shows the initials), not the list.
 */
export function storeLogoOf(slug: string, value: unknown): StoreImage | undefined {
  try {
    return pictureOf(slug, imageOf(value, 'logo'), 'small', { width: 128, height: 128 });
  } catch {
    return undefined;
  }
}

/** A page of the list: its stores and the count of every store that sells now. */
export function publicStorePageOf(value: unknown): {
  readonly items: readonly PublicStore[];
  readonly total: number;
} {
  if (!isRecord(value) || !Array.isArray(value['items'])) throw new StoreAnswerRefused('page');
  const total = value['total'];
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) {
    throw new StoreAnswerRefused('total');
  }
  return { items: value['items'].map(publicStoreOf), total };
}

/** The store page from a public store; `area` is the display name of its ServiceArea. */
export function shopOf(store: PublicStore, area: string): SellerShop {
  const shop: SellerShop = {
    id: store.slug,
    name: store.name,
    location: area,
    sellingSince: store.sellingSince,
    ...(store.sellerId === undefined ? {} : { sellerId: store.sellerId }),
  };
  const logoImage = pictureOf(store.slug, store.logo, 'large', undefined);
  const banner = pictureOf(store.slug, store.banner, 'large', undefined);
  const about = store.about === null || store.about === undefined ? '' : store.about.trim();
  const withParts: SellerShop = {
    ...shop,
    ...(about === '' ? {} : { about }),
    ...(logoImage === undefined ? {} : { logoImage }),
    ...(banner === undefined ? {} : { banner }),
    ...(store.certifications === undefined || store.certifications === null
      ? {}
      : {
          certificates: store.certifications.map(({ code, name, description }) => ({
            type: code,
            name,
            ...(description === null ? {} : { description }),
          })),
        }),
  };
  if (store.minimumOrder === undefined) return { ...withParts, minimumUnknown: true };
  return store.minimumOrder === null
    ? withParts
    : { ...withParts, minimumOrder: store.minimumOrder };
}

/** One card of the sellers page from a public store. */
export function listingOf(store: Omit<PublicStore, 'certifications'>, area: string): SellerListing {
  const listing: SellerListing = {
    id: store.slug,
    name: store.name,
    city: area,
    sellingSince: store.sellingSince,
    certifications: [],
    categories: [],
    sameDay: false,
    thumbnails: [],
  };
  const logoImage = pictureOf(store.slug, store.logo, 'small', { width: 128, height: 128 });
  const withLogo: SellerListing = logoImage === undefined ? listing : { ...listing, logoImage };
  if (store.minimumOrder === undefined) return { ...withLogo, minimumUnknown: true };
  return store.minimumOrder === null ? withLogo : { ...withLogo, minimumOrder: store.minimumOrder };
}

/** The sellers page's read from real stores: no filter or facet the API cannot answer yet. */
export function sellerResultsOf(
  stores: readonly PublicStore[],
  total: number,
  areaOf: (code: string) => string,
): SellerResults {
  return {
    items: stores.map((store) =>
      listingOf(store, store.serviceAreaName ?? areaOf(store.serviceAreaCode)),
    ),
    total,
    all: total,
    location: 'unknown',
    facets: {
      newSellers: 0,
      sameDay: 0,
      certifications: [],
      categories: [],
      minimums: [],
      distances: [],
    },
    sorts: ['name', 'newest'],
    filtersOffered: false,
  };
}

// ---------------------------------------------------------------------------------------------
// The directory read (`GET search/stores/directory`): every public store with the data the filters
// and the card need, the matching total, the sorts on offer and the facet counts. Same rule as
// above: an answer that is not the expected shape is refused whole.

/** The delivery methods the directory names. */
export const DELIVERY_METHODS = ['pickup', 'instant', 'same-day', 'scheduled'] as const;
const NAME_ENTRY_MAX = 100;
const LIST_MAX = 200;

/** The sorts the directory can answer, by their API name. */
const API_SORTS: Readonly<Record<string, SellerSort>> = {
  recommended: 'recommended',
  popular: 'popular',
  name: 'name',
  newest: 'newest',
  'top-rated': 'top-rated',
  'lowest-minimum': 'lowest-minimum',
};

interface NamedCode {
  readonly code: string;
  readonly name: string;
}

/** A store of the directory: the public store plus what the filters and the card use. */
export interface DirectoryStore extends Omit<PublicStore, 'certifications'> {
  readonly serviceAreaName: string | null;
  readonly newStore: boolean;
  readonly activities: readonly NamedCode[];
  readonly certifications: readonly NamedCode[];
  /** null: the delivery methods could not be read now. */
  readonly delivery: readonly string[] | null;
  readonly rating: { readonly satisfiedPercent: number; readonly count: number } | null;
  readonly productCount?: number;
  /** The goods amount from which its delivery is free now; null: none, or not known. */
  readonly freeDeliveryOver: Money | null;
}

export interface Directory {
  readonly items: readonly DirectoryStore[];
  readonly total: number;
  readonly all: number;
  readonly sorts: readonly SellerSort[];
  readonly facets: SellerFacets;
}

const count = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1e9) {
    throw new StoreAnswerRefused(what);
  }
  return value;
};

function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value) || value.length > LIST_MAX) throw new StoreAnswerRefused(what);
  return value;
}

function recordOf(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new StoreAnswerRefused(what);
  return value;
}

function nameOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > NAME_ENTRY_MAX) {
    throw new StoreAnswerRefused(what);
  }
  return value;
}

function codeOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || !CODE.test(value)) throw new StoreAnswerRefused(what);
  return value;
}

const namedCodes = (value: unknown, what: string): NamedCode[] =>
  listOf(value, what).map((entry) => {
    const row = recordOf(entry, what);
    return { code: codeOf(row['code'], `${what}.code`), name: nameOf(row['name'], `${what}.name`) };
  });

function methodOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || !(DELIVERY_METHODS as readonly string[]).includes(value)) {
    throw new StoreAnswerRefused(what);
  }
  return value;
}

/** One store of the directory, checked field by field. */
export function directoryStoreOf(value: unknown): DirectoryStore {
  const store = publicStoreOf(value);
  const row = recordOf(value, 'store');
  const delivery = row['delivery'];
  const rating = row['rating'];
  let ratingRead: DirectoryStore['rating'] = null;
  if (rating !== undefined && rating !== null) {
    const r = recordOf(rating, 'rating');
    const percent = count(r['satisfiedPercent'], 'rating.satisfiedPercent');
    if (percent > 100) throw new StoreAnswerRefused('rating.satisfiedPercent');
    ratingRead = { satisfiedPercent: percent, count: count(r['count'], 'rating.count') };
  }
  const productCount = row['productCount'];
  return {
    ...store,
    serviceAreaName: store.serviceAreaName ?? null,
    newStore: row['newStore'] === true,
    activities: namedCodes(row['activities'] ?? [], 'activities'),
    certifications: namedCodes(row['certifications'] ?? [], 'certifications'),
    delivery:
      delivery === undefined || delivery === null
        ? null
        : listOf(delivery, 'delivery').map((m) => methodOf(m, 'delivery')),
    rating: ratingRead,
    freeDeliveryOver: moneyOf(row['freeDeliveryOver'], 'freeDeliveryOver') ?? null,
    ...(productCount === undefined || productCount === null
      ? {}
      : { productCount: count(productCount, 'productCount') }),
  };
}

function facetsOf(value: unknown): SellerFacets {
  const f = recordOf(value, 'facets');
  const named = (list: unknown, what: string) =>
    listOf(list ?? [], what).map((entry) => {
      const row = recordOf(entry, what);
      return {
        id: codeOf(row['code'], `${what}.code`),
        name: nameOf(row['name'], `${what}.name`),
        count: count(row['count'], `${what}.count`),
      };
    });
  const delivery = listOf(f['delivery'] ?? [], 'facets.delivery').map((entry) => {
    const row = recordOf(entry, 'facets.delivery');
    return {
      id: methodOf(row['method'], 'facets.delivery.method'),
      count: count(row['count'], 'facets.delivery.count'),
    };
  });
  const minimums = listOf(f['minimums'] ?? [], 'facets.minimums').map((entry) => {
    const row = recordOf(entry, 'facets.minimums');
    const id = row['id'];
    if (typeof id !== 'string' || !/^(none|le-[0-9]{1,15})$/.test(id)) {
      throw new StoreAnswerRefused('facets.minimums.id');
    }
    const max = moneyOf(row['max']);
    return {
      id,
      count: count(row['count'], 'facets.minimums.count'),
      bucket: max ? { id, max } : { id },
    };
  });
  const rating = f['rating'];
  const topRated =
    rating === undefined || rating === null
      ? undefined
      : count(recordOf(rating, 'facets.rating')['count'], 'facets.rating.count');
  // Absent from an answer or null: not offered, so the option stays hidden.
  const optional = (key: 'freeDelivery' | 'offers' | 'openNow' | 'following') => {
    const found = f[key];
    return found === undefined || found === null ? {} : { [key]: count(found, `facets.${key}`) };
  };
  const sameDay = delivery.find((d) => d.id === 'same-day')?.count ?? 0;
  return {
    newSellers: count(f['newStores'] ?? 0, 'facets.newStores'),
    sameDay,
    certifications: named(f['certifications'], 'facets.certifications'),
    categories: named(f['types'], 'facets.types'),
    minimums,
    delivery,
    ...(topRated === undefined ? {} : { topRated }),
    ...optional('freeDelivery'),
    ...optional('offers'),
    ...optional('openNow'),
    ...optional('following'),
    distances: [],
  };
}

/** The directory's answer, checked whole. */
export function directoryOf(value: unknown): Directory {
  const body = recordOf(value, 'directory');
  const sorts = listOf(body['sorts'] ?? [], 'sorts').flatMap((s) => {
    const sort = typeof s === 'string' ? API_SORTS[s] : undefined;
    return sort === undefined ? [] : [sort];
  });
  return {
    items: listOf(body['items'], 'items').map(directoryStoreOf),
    total: count(body['total'], 'total'),
    all: count(body['all'], 'all'),
    sorts,
    facets: facetsOf(body['facets'] ?? {}),
  };
}

/** One card of the sellers page from a directory store. */
export function directoryListingOf(
  store: DirectoryStore,
  areaOf: (code: string) => string,
): SellerListing {
  const base = listingOf(store, store.serviceAreaName ?? areaOf(store.serviceAreaCode));
  return {
    ...base,
    certifications: store.certifications.map((c) => ({ type: c.code, name: c.name })),
    categories: store.activities,
    newStore: store.newStore,
    sameDay: store.delivery?.includes('same-day') === true,
    ...(store.delivery === null ? {} : { delivery: store.delivery }),
    ...(store.freeDeliveryOver === null ? {} : { freeDeliveryOver: store.freeDeliveryOver }),
    ...(store.rating === null || store.rating.count === 0
      ? {}
      : { ratings: { satisfaction: store.rating.satisfiedPercent, count: store.rating.count } }),
    ...(store.productCount === undefined ? {} : { productCount: store.productCount }),
  };
}

/** The sellers page's read from the directory: every filter, count and sort the API answered. */
export function directoryResultsOf(
  directory: Directory,
  items: readonly DirectoryStore[],
  areaOf: (code: string) => string,
): SellerResults {
  return {
    items: items.map((store) => directoryListingOf(store, areaOf)),
    total: directory.total,
    all: directory.all,
    location: 'unknown',
    facets: directory.facets,
    sorts: directory.sorts,
  };
}
