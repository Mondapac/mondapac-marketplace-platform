import { searchCardsOf, isObject, textOf } from './home-source.ts';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import type { PhotoUrl } from './photos.ts';
import type {
  Brand,
  BrandEntry,
  BrandImage,
  BrandIndex,
  BrandMove,
  BrandPage,
  StoreProducts,
} from './types.ts';

// The buyer brand pages on real data (design B5): `GET catalog/brands` (the A to Z list),
// `GET catalog/brands/<slug>` (an active brand with its live product count) and
// `GET search/products?brand=<slug>` (a page of the brand's products in the buyer's Market). Every
// answer is untrusted: it is checked field by field here before it becomes a link, a heading or a
// card, and a malformed body is a failed read, never half a page.

/** The shape of a brand slug (catalog `isBrandSlug`): words joined by single hyphens, 80 at most. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
const SLUG_MAX = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Cards under the header: the short list that ends with "See all N". */
export const BRAND_PREVIEW_SIZE = 12;
/** Cards per page of the full list. */
export const BRAND_PAGE_SIZE = 24;
/** The API refuses a page beyond this (search `MAX_PAGE`). */
export const BRAND_MAX_PAGE = 100;

export const isBrandSlug = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= SLUG_MAX && SLUG.test(value);

/**
 * Where a brand's picture is served from, by its image id and slot (brands v2 phase 2: the API's
 * public route `catalog/brand-images/<market>/<id>/<size>`). Undefined: no picture, so the page
 * uses the brand's monogram and the neutral header.
 */
export type BrandImageSource = (imageId: string, slot: 'logo' | 'header') => BrandImage | undefined;

/** No pictures (no image origin, or a host with no Market): monograms and the neutral header. */
export const NO_BRAND_IMAGES: BrandImageSource = () => undefined;

const MARKET_ID = /^[A-Z]{2}$/u;

/**
 * The brand pictures of a photo origin and Market (`STOREFRONT_IMAGE_ORIGIN`, the host's Market),
 * built by code from a checked id only: the logo at 256 px and the header at 1600 x 400, as WebP.
 * The sizes reserve the space; the boxes fit the picture (`object-fit`).
 */
export function brandImageBuilder(
  origin: string | null,
  marketId: string | null,
): BrandImageSource {
  if (origin === null || marketId === null || !MARKET_ID.test(marketId)) return NO_BRAND_IMAGES;
  return (imageId, slot) => {
    if (!UUID.test(imageId)) return undefined;
    const id = imageId.toLowerCase();
    const base = `${origin}/catalog/brand-images/${marketId}/${id}`;
    return slot === 'logo'
      ? { src: `${base}/l256.webp`, width: 256, height: 256 }
      : { src: `${base}/h1600.webp`, width: 1600, height: 400 };
  };
}

export const logoOf = (
  id: unknown,
  alt: unknown,
  images: BrandImageSource,
): (BrandImage & { readonly alt: string }) | undefined => {
  const text = textOf(alt, 200);
  if (typeof id !== 'string' || !UUID.test(id) || text === undefined) return undefined;
  const image = images(id, 'logo');
  return image === undefined ? undefined : { ...image, alt: text };
};

/** The page number of a `?page=` value: a whole number from 1 up, else 1. */
export function brandPageNumber(value: string | string[] | undefined): number {
  if (typeof value !== 'string' || !/^[0-9]{1,3}$/u.test(value)) return 1;
  const page = Number(value);
  return page >= 1 && page <= BRAND_MAX_PAGE ? page : 1;
}

/** Whether `?all=1` asks for the full list. */
export const brandAllOf = (value: string | string[] | undefined): boolean => value === '1';

/** The API path of one page of a brand's products; `slug` is already checked. */
export function brandProductsPath(slug: string, page: number, pageSize: number): string {
  const params = new URLSearchParams({
    brand: slug,
    page: String(page),
    pageSize: String(pageSize),
  });
  return `search/products?${params.toString()}`;
}

/** The brand of the A to Z answer, or null when the body is not one. */
export function brandIndexOf(
  body: unknown,
  images: BrandImageSource = NO_BRAND_IMAGES,
): BrandIndex | null {
  if (!isObject(body) || !Array.isArray(body.sections) || typeof body.truncated !== 'boolean')
    return null;
  const sections: { letter: string; brands: BrandEntry[] }[] = [];
  const seen = new Set<string>();
  for (const raw of body.sections as unknown[]) {
    if (!isObject(raw) || typeof raw.letter !== 'string' || !Array.isArray(raw.brands)) return null;
    // `A` to `Z`, or `#`: one character, never markup.
    if (!/^[A-Z#]$/u.test(raw.letter)) continue;
    const brands: BrandEntry[] = [];
    for (const item of raw.brands as unknown[]) {
      if (!isObject(item)) continue;
      const name = textOf(item.name, 120);
      if (!isBrandSlug(item.slug) || name === undefined || seen.has(item.slug)) continue;
      seen.add(item.slug);
      const logo = logoOf(item.logoImageId, item.logoAlt, images);
      brands.push({ slug: item.slug, name, ...(logo === undefined ? {} : { logo }) });
    }
    if (brands.length > 0) sections.push({ letter: raw.letter, brands });
  }
  return { sections, truncated: body.truncated };
}

/** A language code as the languages registry writes one (`fa`, `zh-Hant`). */
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/u;
const languageOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= 35 && LANGUAGE.test(value) ? value : undefined;

/**
 * The short description for a buyer who reads `locale` (brands upgrade PR 3.3): the translation in
 * that language, else the source text in its own language. The answer holds every published
 * language, so the shared read (./page-read-cache.ts) is the same for every buyer.
 */
function summaryOf(
  body: Record<string, unknown>,
  locale: string,
): Pick<Brand, 'summary' | 'summaryLocale'> {
  const source = languageOf(body.summaryLocale);
  if (source !== locale && Array.isArray(body.texts)) {
    for (const row of body.texts as unknown[]) {
      if (!isObject(row) || row.locale !== locale) continue;
      const summary = textOf(row.summary, 1000);
      if (summary !== undefined) return { summary, summaryLocale: locale };
    }
  }
  const summary = textOf(body.summary, 1000);
  if (summary === undefined) return {};
  return { summary, ...(source === undefined ? {} : { summaryLocale: source }) };
}

/** The admin's search texts; undefined when the answer has none. */
function seoOf(value: unknown): Brand['seo'] {
  if (!isObject(value)) return undefined;
  const title = textOf(value.title, 60);
  const description = textOf(value.description, 160);
  return {
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    noindex: value.noindex === true,
  };
}

const isPercent = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;

/** The header's focus point: two whole percents, or undefined (the centre). */
function focusOf(value: unknown): { readonly x: number; readonly y: number } | undefined {
  if (!isObject(value) || !isPercent(value.x) || !isPercent(value.y)) return undefined;
  return { x: value.x, y: value.y };
}

/** The brand of the page's answer for a buyer who reads `locale`, or null when it is not a brand. */
export function brandOf(
  body: unknown,
  images: BrandImageSource = NO_BRAND_IMAGES,
  locale: string = DEFAULT_LOCALE,
): Brand | null {
  if (!isObject(body)) return null;
  const name = textOf(body.name, 120);
  const { productCount } = body;
  if (!isBrandSlug(body.slug) || name === undefined) return null;
  if (typeof productCount !== 'number' || !Number.isSafeInteger(productCount) || productCount < 0)
    return null;
  const seo = seoOf(body.seo);
  const focus = focusOf(body.headerFocus);
  const country =
    typeof body.originCountry === 'string' && /^[A-Z]{2}$/u.test(body.originCountry)
      ? body.originCountry
      : undefined;
  const logo = logoOf(body.logoImageId, body.logoAlt, images);
  const header =
    typeof body.headerImageId === 'string' && UUID.test(body.headerImageId)
      ? images(body.headerImageId, 'header')
      : undefined;
  return {
    slug: body.slug,
    name,
    ...summaryOf(body, locale),
    ...(seo === undefined ? {} : { seo }),
    ...(country === undefined ? {} : { originCountry: country }),
    ...(logo === undefined ? {} : { logo }),
    ...(header === undefined
      ? {}
      : { header: { ...header, ...(focus === undefined ? {} : { focus }) } }),
    productCount,
  };
}

/** The API path of a brand by slug; the proxy and the page ask the same one, so they share it. */
export const brandReadPath = (slug: string): string => `catalog/brands/${encodeURIComponent(slug)}`;

/**
 * Where the brand asked for as `slug` went, or null when the answer is no move: another slug,
 * checked, never a URL and never the asked slug itself (which would loop).
 */
export function brandMoveOf(body: unknown, slug: string): BrandMove | null {
  if (!isObject(body) || typeof body.permanent !== 'boolean') return null;
  if (!isBrandSlug(body.redirectTo) || body.redirectTo === slug) return null;
  return { movedTo: body.redirectTo, permanent: body.permanent };
}

/**
 * The products of the brand from the API's search answer. A body that is not a page (no `items`
 * list, no boolean `hasMore`) is `failed`: the section says so, the rest of the page stays.
 */
export function brandProductsOf(
  body: unknown,
  page: number,
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null,
): StoreProducts {
  if (!isObject(body)) return { kind: 'failed', page };
  const { items, hasMore } = body;
  if (!Array.isArray(items) || typeof hasMore !== 'boolean') return { kind: 'failed', page };
  return { kind: 'ok', items: searchCardsOf(items, slugs, photo), page, hasMore };
}

/** The page from its parts, in one place so the loader and the sample build it the same way. */
export const brandPageOf = (brand: Brand, products: StoreProducts, all: boolean): BrandPage => ({
  brand,
  products,
  all,
});
