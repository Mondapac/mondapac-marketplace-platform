import 'server-only';
import { apiGet, READ_TIMEOUT_MS, type ApiRead, type ReadOptions } from './api.ts';
import { isObject, textOf, safeHref } from './checks.ts';
import { storefrontApiConfig } from './config.ts';
import { NO_BRAND_IMAGES, type BrandImageSource } from './brands.ts';
import { brandImages, photoUrls } from './photo-source.ts';
import { imageRefOf, imageRefsOf, photoSetOf, type PhotoUrl } from './photos.ts';
import { brandHeaderOf, faqOf, imageTextOf, stripOf, textSectionOf } from './info-page-source.ts';
import { storeLogoOf } from './real-sellers.ts';
import { tilesOf } from './tiles-source.ts';
import { widePictureOf } from './module-pictures.ts';
import { departmentsOf } from './departments.ts';
import { SAMPLE_CONTENT } from './sample-home.ts';
import { showcaseIdsOf, showcasesOf, showcasesPath } from './showcase-source.ts';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { categoryPictureUrl } from './category-picture.ts';
import { categoriesPath, languageQuery } from './language-query.ts';
import { pageLayoutOf, type LayoutSection } from './page-layout.ts';
import { emptySet, legacySlideOf, PLACEHOLDER_KEYS } from './slides.ts';
import { slidersOf } from './slider-source.ts';
import { planProgramsOf, planSectionOf } from './plan-source.ts';
import { isShowableSale, packDateOf } from './pack-date.ts';
import { onSale, type Sale } from './sale.ts';
import type {
  CertificationBadge,
  Category,
  HomeSection,
  Money,
  ShelfCard,
  PromoBanner,
  HomeSeller,
  SlideSet,
  ShowcaseView,
} from './types.ts';

// The home page's read of the published layout (`GET storefront/pages/home`, PR #401), the live
// category tree (`GET catalog/categories`) and the product shelves (`GET search/bestsellers`,
// `GET search/specials`, `GET search/products`, PR #408). Every answer is checked here before it
// becomes a card or a banner: text stays text, links are site paths or https only, prices need a
// currency. Where the API answers nothing, the section is left out; where its read failed
// (refused, too slow, unreachable), the section becomes a `failed` one, which the page shows as
// "This section didn't load" with Try again, so a fault is never mistaken for an empty store.
// With the API on, no sample data is ever shown (the sample home is only for API_BASE_URL empty).
//
// Not in the API yet, so left off the cards: prices of category shelves (no add button either),
// store delivery windows and logos. Seller names, seals and "Only N left" come with the search,
// best-sellers and specials items (`sellerName`, `badges`, `onlyLeft`).
// Every module the home page and a landing page allow is drawn, in the order of the layout
// (page editor design v5, phase 0): the info strip, text block, image and text, questions and
// brand header included. Only a shelf whose source has no public read yet (a linked seller or
// product, a seller, tag or manual shelf) is left out.

export interface HomeContent {
  readonly sections: readonly HomeSection[];
  /** The page's sections and columns (page editor 2.2); absent: draw `sections` one after another. */
  readonly layout?: readonly LayoutSection[];
  readonly categories: readonly Category[];
  readonly sellers: readonly HomeSeller[];
}

/** The ready-made banner images the buyer app holds, by their layout key. */
const BANNER_IMAGES: ReadonlySet<string> = PLACEHOLDER_KEYS;

const SHELF_LIMIT_MAX = 24;

const SAMPLE_HOME: HomeContent = {
  sections: SAMPLE_CONTENT.home,
  categories: SAMPLE_CONTENT.categories,
  sellers: SAMPLE_CONTENT.sellers,
};

const EMPTY_HOME: HomeContent = { sections: [], categories: [], sellers: [] };

/** The home when its layout could not be read: one "didn't load" message with Try again. */
const FAILED_HOME: HomeContent = { sections: [{ kind: 'failed' }], categories: [], sellers: [] };

/**
 * Whether the layout read failed for a reason other than "no page published": the API's own
 * `storefront.page-not-found` is an empty home, anything else (a 5xx such as the limiter's 503
 * `access.unavailable`, a 429, a time-out, a bad answer) is a fault.
 */
function layoutReadFailed(page: ApiRead<unknown>): boolean {
  return page.kind === 'failed' && page.code !== 'storefront.page-not-found';
}

const DEFAULT_TITLE = {
  bestsellers: 'Best sellers',
  specials: 'Special prices this week',
  sellers: 'Sellers near you',
} as const;

type Json = Readonly<Record<string, unknown>>;

export { isObject, textOf, safeHref } from './checks.ts';

const limitOf = (value: unknown, fallback: number, max: number): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? Math.min(value, max)
    : fallback;

/** Money as the API sends it (minor units as a decimal string, ISO 4217 code). */
export function moneyOf(value: unknown): Money | undefined {
  if (!isObject(value) || typeof value.currency !== 'string') return undefined;
  if (!/^[A-Z]{3}$/u.test(value.currency)) return undefined;
  const text = typeof value.amount === 'number' ? String(value.amount) : value.amount;
  if (typeof text !== 'string' || !/^[0-9]{1,15}$/u.test(text)) return undefined;
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? { amount, currency: value.currency } : undefined;
}

interface LiveCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly slug: string;
  readonly name: string;
  readonly picture?: string;
}

/**
 * The live tree as the home page's categories: the top level with its direct children. `hidden`
 * holds the top categories the menus leave out (no listed product, or Show in menu is off): the
 * category tiles leave them out too, while a shelf or a showcase still finds their names.
 */
export function categoriesOf(
  body: unknown,
  mediaOrigin: string | null = null,
): {
  readonly top: readonly (Category & { readonly id: string })[];
  readonly hidden: ReadonlySet<string>;
  readonly slugs: ReadonlyMap<string, string>;
  /** The department slug of each category id: a card's `category` (see ./departments.ts). */
  readonly departments: ReadonlyMap<string, string>;
  /** The name of each category id (a showcase's automatic title). */
  readonly names: ReadonlyMap<string, string>;
} {
  const rows: LiveCategory[] = [];
  const hidden = new Set<string>();
  if (isObject(body) && Array.isArray(body.categories)) {
    for (const row of body.categories as unknown[]) {
      if (!isObject(row) || typeof row.id !== 'string') continue;
      const slug = textOf(row.slug, 120);
      const name = textOf(row.name, 120);
      if (slug === undefined || name === undefined || !/^[a-z0-9-]+$/u.test(slug)) continue;
      const parentId = typeof row.parentId === 'string' ? row.parentId : null;
      const picture = categoryPictureUrl(row.imageUrl, mediaOrigin);
      // As in ./category-tree.ts: an answer without the field counts as shown.
      if (row.inMenu === false) hidden.add(row.id);
      rows.push({
        id: row.id,
        parentId,
        slug,
        name,
        ...(picture === undefined ? {} : { picture }),
      });
    }
  }
  const top = rows
    .filter((c) => c.parentId === null)
    .map((c) => ({
      id: c.id,
      code: c.slug,
      name: c.name,
      shortName: c.name,
      ...(c.picture === undefined ? {} : { picture: c.picture }),
      children: rows
        .filter((k) => k.parentId === c.id)
        .map((k) => ({ code: k.slug, name: k.name })),
    }));
  return {
    top,
    hidden,
    slugs: new Map(rows.map((c) => [c.id, c.slug])),
    departments: departmentsOf(rows),
    names: new Map(rows.map((c) => [c.id, c.name])),
  };
}

/** A certification type code, as the product page checks it. */
const TYPE_CODE = /^[a-z][a-z0-9-]{1,31}$/u;
/** A seal artwork key (certification's own shape). */
const ARTWORK_KEY = /^[a-z][a-z0-9-]{0,63}$/u;
/** The most seals a card shows (the API sends at most 2: two fit a phone tile). */
export const MAX_CARD_SEALS = 2;
/** The largest "Only N left" a card shows: a bigger number is not a low band and is ignored. */
const MAX_ONLY_LEFT = 99;

/**
 * The seals of a card from the untrusted `badges` list: each is catalog's live badge (built from
 * evaluateClaim; AI rule R1), checked field by field here. A badge with any field missing or out
 * of shape is dropped whole, never shown in part; one per type, at most {@link MAX_CARD_SEALS}.
 */
export function cardSealsOf(raw: unknown): CertificationBadge[] {
  if (!Array.isArray(raw)) return [];
  const seals: CertificationBadge[] = [];
  for (const item of raw as unknown[]) {
    if (seals.length === MAX_CARD_SEALS) break;
    if (!isObject(item)) continue;
    const { typeCode, artworkKey } = item;
    const label =
      typeof item.typeName === 'string' && item.typeName.length <= 200
        ? textOf(item.typeName, 200)
        : undefined;
    if (typeof typeCode !== 'string' || !TYPE_CODE.test(typeCode) || label === undefined) continue;
    if (typeof artworkKey !== 'string' || !ARTWORK_KEY.test(artworkKey)) continue;
    if (seals.some((seal) => seal.type === typeCode)) continue;
    seals.push({ type: typeCode, label, artwork: artworkKey });
  }
  return seals;
}

/** "Only N left": a whole number from 1 to {@link MAX_ONLY_LEFT}; anything else is no line. */
const onlyLeftOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ONLY_LEFT
    ? value
    : undefined;

const UNIT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const uuidOf = (value: unknown): string | undefined =>
  typeof value === 'string' && UNIT_UUID.test(value) ? value.toLowerCase() : undefined;

/** The `sale` of an item (`from`, `varies`, `was`), or undefined when it has none that is usable. */
function saleOf(raw: unknown): Sale | undefined {
  if (!isObject(raw)) return undefined;
  const price = moneyOf(raw.from);
  return price === undefined || !isShowableSale(raw.packDate)
    ? undefined
    : {
        price,
        was: moneyOf(raw.was),
        varies: raw.varies === true,
        packDate: packDateOf(raw.packDate),
      };
}

/**
 * A shelf item as a card, or null when it cannot be shown: no id or name, or a price that excludes
 * tax (the card says "incl. any GST"). Without a price (category shelves carry none yet, nor
 * does a price without a currency) the card shows no price and no add button. The seller's store
 * name, the seals and "Only N left" are shown only as the item carries them: a seal is never built
 * here (AI rule R1: only catalog's live badges, from evaluateClaim, become one).
 */
export function cardOf(
  item: unknown,
  /** The department slug of each category id ({@link departmentsOf}): the card's `category`. */
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null = null,
  allImages = false,
): ShelfCard | null {
  if (!isObject(item) || typeof item.productId !== 'string') return null;
  const name = textOf(item.name, 200);
  const price = moneyOf(item.price);
  if (name === undefined || (price !== undefined && item.taxInclusive === false)) return null;
  // The struck-through price: the API sends `regularPrice` only when the Market's was-price rule
  // allows it (AU: sold at that price on at least 28 of the last 90 days, checked by promotions);
  // otherwise it is null and the card shows the special on its own. The checks below never add a
  // "was" the API did not send.
  const regular = moneyOf(item.regularPrice);
  const wasPrice =
    price !== undefined &&
    regular !== undefined &&
    regular.currency === price.currency &&
    regular.amount > price.amount
      ? regular
      : undefined;
  const firstCategory: unknown = Array.isArray(item.categoryIds)
    ? (item.categoryIds as unknown[])[0]
    : undefined;
  // The card's photo: the item's `primaryImage` when it is a well-formed reference and photos are
  // on; otherwise the card keeps its category illustration.
  const ref = imageRefOf(item.primaryImage);
  const imageUrl =
    photo === null || ref === undefined ? undefined : photo(item.productId, ref.imageId, 'medium');
  const imageSet =
    photo === null || ref === undefined || imageUrl === undefined
      ? undefined
      : photoSetOf(photo, item.productId, ref, 'medium');
  // Every photo of the item (`images`, at most 8), as large URLs, only when `allImages` is set (the
  // sitemap: other pages hand cards to client components and do not need them); an item that only
  // carries `primaryImage` lists that one.
  const listed = imageRefsOf(item.images);
  const large =
    photo === null || !allImages
      ? []
      : (listed.length > 0 ? listed : ref === undefined ? [] : [ref])
          .map((r) => photo(item.productId as string, r.imageId, 'large'))
          .filter((u): u is string => u !== undefined);
  // The sell unit the add button carts: shelf items name the Variant their price is on; a search
  // item names it only when exactly one unit matches (`cartVariantId`).
  const offerId = uuidOf(item.offerId);
  const unitVariant = uuidOf(item.cartVariantId) ?? uuidOf(item.variantId);
  const unit =
    price !== undefined && offerId !== undefined && unitVariant !== undefined
      ? { offerId, variantId: unitVariant }
      : undefined;
  const lowStock = onlyLeftOf(item.onlyLeft);
  // The card shows one Offer (its price, seller and seals), so its link opens that Offer.
  const sellerId = uuidOf(item.sellerId);
  const card: ShelfCard = {
    id: item.productId,
    name,
    sellerName: textOf(item.sellerName, 120) ?? '',
    ...(sellerId === undefined ? {} : { sellerId }),
    ...(unit === undefined ? {} : { unit }),
    category: (typeof firstCategory === 'string' ? slugs.get(firstCategory) : undefined) ?? '',
    ...(price === undefined ? {} : { price }),
    ...(price !== undefined && item.priceFrom === true ? { priceFrom: true } : {}),
    ...(wasPrice === undefined ? {} : { wasPrice }),
    // An item of the specials shelf (it carries the special's end) is on special even when the
    // was-price rule withholds the regular price: the pill says so, no saving is shown.
    ...(price !== undefined && typeof item.specialEndsAt === 'string' ? { onSpecial: true } : {}),
    certifications: cardSealsOf(item.badges),
    // The low band of the unit the card carts (the API sends it for that unit only): it also caps
    // the card's stepper.
    ...(lowStock === undefined ? {} : { lowStock }),
    ...(imageUrl === undefined ? {} : { imageUrl }),
    ...(imageUrl === undefined || imageSet === undefined ? {} : { imageSet }),
    ...(large.length === 0 ? {} : { largeImages: large }),
  };
  return onSale(card, saleOf(item.sale));
}

/**
 * A search item as a card: the shelf card (./home-source.ts) with the item's price (the lowest of
 * the matching in-stock variants, "From" when they differ) and the variant a filter chose. Search
 * prices always include tax; an item without one shows no price.
 */
export function searchCardOf(
  item: unknown,
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null,
  allImages = false,
): ShelfCard | null {
  if (!isObject(item)) return null;
  const { price: rawPrice, variantId, ...rest } = item;
  const card = cardOf(rest, slugs, photo, allImages);
  if (card === null) return null;
  const price: Money | undefined = isObject(rawPrice) ? moneyOf(rawPrice.from) : undefined;
  // The add button carts the unit only when exactly one matches (the API's `cartVariantId`).
  const cartVariant = item.cartVariantId;
  const offerId = item.offerId;
  const unit =
    price !== undefined &&
    typeof cartVariant === 'string' &&
    UNIT_UUID.test(cartVariant) &&
    typeof offerId === 'string' &&
    UNIT_UUID.test(offerId)
      ? { offerId: offerId.toLowerCase(), variantId: cartVariant.toLowerCase() }
      : undefined;
  const priced: ShelfCard = {
    ...card,
    ...(unit === undefined ? {} : { unit }),
    ...(price === undefined
      ? {}
      : { price, ...(isObject(rawPrice) && rawPrice.varies === true ? { priceFrom: true } : {}) }),
    ...(typeof variantId === 'string' && UNIT_UUID.test(variantId) ? { variantId } : {}),
  };
  return onSale(priced, saleOf(item.sale));
}

/** The cards of a search answer's items (the store and brand pages), one per product, in order. */
export function searchCardsOf(
  items: readonly unknown[],
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null = null,
): ShelfCard[] {
  const seen = new Set<string>();
  const cards: ShelfCard[] = [];
  for (const item of items) {
    const card = searchCardOf(item, slugs, photo);
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  return cards;
}

/** The cards of a shelf answer, one per product, in shelf order. */
export function cardsOf(
  body: unknown,
  slugs: ReadonlyMap<string, string>,
  photo: PhotoUrl | null = null,
  allImages = false,
): ShelfCard[] {
  if (!isObject(body) || !Array.isArray(body.items)) return [];
  const seen = new Set<string>();
  const cards: ShelfCard[] = [];
  for (const item of body.items as unknown[]) {
    const card = cardOf(item, slugs, photo, allImages);
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  return cards;
}

/** A layout banner as a promo; the first banner of the page is the primary one. */
export function bannerOf(
  config: Json,
  id: string,
  primary: boolean,
  media: string | null = null,
): PromoBanner | null {
  const title = textOf(config.title, 80);
  if (title === undefined) return null;
  const href = safeHref(config.href);
  const label = textOf(config.ctaLabel, 40);
  const ref = isObject(config.image) ? config.image.ref : undefined;
  // An uploaded picture is a real picture of the banner; a ready-made key stays the decorative art.
  const library = typeof ref === 'string' && !BANNER_IMAGES.has(ref);
  const picture = library ? widePictureOf(config.image, media) : undefined;
  const arranged =
    config.textPlacement === 'beside' ||
    config.textAlign === 'center' ||
    config.height === 'low' ||
    config.height === 'high';
  return {
    id,
    variant: primary ? 'primary' : 'secondary',
    title,
    body: textOf(config.subtitle, 160) ?? '',
    ...(href !== undefined && label !== undefined ? { action: { label, href } } : {}),
    images: typeof ref === 'string' && BANNER_IMAGES.has(ref) ? [`/placeholders/${ref}.jpg`] : [],
    ...(picture === undefined ? {} : { picture }),
    ...(arranged
      ? {
          arrange: {
            text: config.textPlacement === 'beside' ? ('beside' as const) : ('over' as const),
            align: config.textAlign === 'center' ? ('center' as const) : ('start' as const),
            height:
              config.height === 'low'
                ? ('low' as const)
                : config.height === 'high'
                  ? ('high' as const)
                  : ('medium' as const),
          },
        }
      : {}),
  };
}

interface Placed {
  readonly id: string;
  readonly module: string;
  readonly config: Json;
}

/** The id of a published page, as the public page read names it; null when it names none. */
export function publishedPageId(body: unknown): string | null {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return null;
  const id = body.page.id;
  return typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id.toLowerCase()
    : null;
}

/** The modules of a published page in slot order, or null when the answer is not a page. */
export function placedModules(body: unknown): Placed[] | null {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return null;
  if (!Array.isArray(body.page.slots)) return null;
  const placed: Placed[] = [];
  for (const slot of body.page.slots as unknown[]) {
    if (!isObject(slot) || !Array.isArray(slot.modules)) continue;
    for (const entry of slot.modules as unknown[]) {
      if (!isObject(entry) || typeof entry.module !== 'string') continue;
      placed.push({
        id: typeof entry.id === 'string' ? entry.id : `${placed.length}`,
        module: entry.module,
        config: isObject(entry.config) ? entry.config : {},
      });
    }
  }
  return placed;
}

type ShelfPlan = {
  readonly kind: 'bestsellers' | 'specials' | 'category';
  readonly path: string;
  readonly title: string;
  readonly href: string;
} | null;

/** The entity a landing page is linked to (`{ type, id }`), as the published page names it. */
export interface PageLink {
  readonly type: string;
  readonly id: string;
}

/** The page's linked entity, or null: system pages have none and an unchecked answer is none. */
export function linkedOf(body: unknown): PageLink | null {
  if (!isObject(body) || !isObject(body.page) || !isObject(body.page.linked)) return null;
  const { type, id } = body.page.linked;
  return typeof type === 'string' && typeof id === 'string' ? { type, id } : null;
}

function shelfPlan(
  config: Json,
  categories: ReturnType<typeof categoriesOf>,
  linked: PageLink | null = null,
): ShelfPlan {
  const source = isObject(config.source) ? config.source : {};
  const limit = limitOf(config.limit, 12, SHELF_LIMIT_MAX);
  const title = textOf(config.title, 80);
  if (source.kind === 'bestsellers' || source.kind === 'specials') {
    return {
      kind: source.kind,
      path: `search/${source.kind}?limit=${limit}`,
      title: title ?? DEFAULT_TITLE[source.kind],
      href: source.kind === 'specials' ? '/offers' : '/best-sellers',
    };
  }
  if (source.kind === 'category' && typeof source.id === 'string') {
    const slug = categories.slugs.get(source.id);
    const name = categories.top.find((c) => c.id === source.id)?.name;
    if (slug === undefined || (title ?? name) === undefined) return null;
    return {
      kind: 'category',
      path: `search/products?category=${encodeURIComponent(source.id)}&pageSize=${limit}`,
      title: (title ?? name) as string,
      href: `/c/${slug}`,
    };
  }
  // A shelf of the page's linked category. A linked seller or product has no public product read
  // by id yet, so such a shelf is left out rather than half drawn.
  if (source.kind === 'linked' && linked?.type === 'category') {
    const slug = categories.slugs.get(linked.id);
    const name = categories.names.get(linked.id);
    if (slug === undefined || (title ?? name) === undefined) return null;
    return {
      kind: 'category',
      path: `search/products?category=${encodeURIComponent(linked.id)}&pageSize=${limit}`,
      title: (title ?? name) as string,
      href: `/c/${slug}`,
    };
  }
  // Seller, tag and manual shelves have no public read yet.
  return null;
}

/** The answers the home page is built from; each read may have failed on its own. */
export interface HomeReads {
  readonly page: ApiRead<unknown>;
  readonly tree: ApiRead<unknown>;
  /** Shelf and store-list answers by their path, as {@link shelfPaths} lists them. */
  readonly shelves: ReadonlyMap<string, ApiRead<unknown>>;
  /** `GET search/showcases?ids=...` for the showcases the layout holds; absent when it holds none. */
  readonly showcases?: ApiRead<unknown>;
  /**
   * Showcase views already read and shaped by the caller (a page's own showcase pipeline: its
   * category, product and de-duplication). A `showcase` module draws the view of its id from here;
   * `showcases` is then not read.
   */
  readonly views?: readonly ShowcaseView[];
}

/** How a layout is turned into sections. */
export interface HomeFromOptions {
  /**
   * The home page and a landing page draw their first banner as the hero (a one-slide slider).
   * A slot of any other page draws every banner as a promo: set this to false there.
   */
  readonly firstBannerIsHero?: boolean;
  /**
   * Shelf sources the page already shows by itself and must not repeat (the Offers page is the
   * list of specials, so its shelf of specials is left out).
   */
  readonly skipShelfKinds?: readonly string[];
  /**
   * A title for a best sellers shelf the admin gave none, in place of "Best sellers" (an empty
   * search shows that shelf as "Popular right now", so it is not read as a result).
   */
  readonly bestsellersTitle?: string;
  /**
   * Each section remembers the page and the module it came from, so the site can count how often
   * the module is shown and clicked (page editor phase 5). Only the public page reads set this: a
   * preview or an admin view never counts.
   */
  readonly trackBlocks?: boolean;
  /**
   * The first section opens the page, so a slider there fetches its first picture at once. False
   * for a slot lower on another page.
   */
  readonly opensPage?: boolean;
}

const SELLERS_LIMIT_MAX = 12;

/** The store-list read of a sellers-near-you module (`GET sellers/stores`, PR #449). */
const storesPath = (config: Json): string =>
  `sellers/stores?pageSize=${limitOf(config.limit, 8, SELLERS_LIMIT_MAX)}`;

/**
 * The store list as the home page's seller tiles: slug, name and the minimum order (null: none). The API
 * gives no delivery window, so the tile shows none; a store without a logo shows its initials. A
 * minimum that cannot be told now (absent) shows no line, never "No minimum order".
 */
export function storesOf(body: unknown): HomeSeller[] {
  if (!isObject(body) || !Array.isArray(body.items)) return [];
  const stores: HomeSeller[] = [];
  for (const item of body.items as unknown[]) {
    if (!isObject(item) || typeof item.slug !== 'string' || !/^[a-z0-9-]{1,80}$/u.test(item.slug)) {
      continue;
    }
    const name = textOf(item.name, 80);
    if (name === undefined || stores.some((s) => s.id === item.slug)) continue;
    const minimum = item.minimumOrder === null ? null : moneyOf(item.minimumOrder);
    const initials = name
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? '')
      .join('')
      .toUpperCase();
    const logoImage = storeLogoOf(item.slug, item.logo);
    stores.push({
      id: item.slug,
      name,
      initials,
      ...(logoImage === undefined ? {} : { logoImage }),
      ...(minimum === undefined ? {} : { minimumOrder: minimum }),
    });
  }
  return stores;
}

/** The shelf and store-list reads a published home page needs. */
export function shelfPaths(page: ApiRead<unknown>, tree: ApiRead<unknown>): string[] {
  const placed = page.kind === 'ok' ? placedModules(page.body) : null;
  const categories = categoriesOf(tree.kind === 'ok' ? tree.body : null);
  const linked = page.kind === 'ok' ? linkedOf(page.body) : null;
  const paths = (placed ?? [])
    .map((m) =>
      m.module === 'product-shelf'
        ? shelfPlan(m.config, categories, linked)?.path
        : m.module === 'sellers-near-you'
          ? storesPath(m.config)
          : undefined,
    )
    .filter((path) => path !== undefined);
  return [...new Set(paths)];
}

/** The layout with `set` as its hero: the first section, replacing any other. */
function withHero(content: HomeContent, set: SlideSet): HomeContent {
  const rest = content.sections.filter((section) => section.kind !== 'hero');
  return { ...content, sections: [{ kind: 'hero', set }, ...rest] };
}

/**
 * The home content from the API's answers, with sample data where they hold nothing.
 *
 * The top of the home page is its Home top slider, a `slider` module like any other (slider PR 1.4:
 * today's slides moved into it). A page that holds no slider module, such as a landing page, still
 * draws its first `banner` as a one-slide slider at the top, as before; banners after the first
 * stay promos.
 */
export function homeFrom(
  reads: HomeReads,
  photo: PhotoUrl | null = null,
  media: string | null = null,
  brandImages: BrandImageSource = NO_BRAND_IMAGES,
  options: HomeFromOptions = {},
): HomeContent {
  const placed = reads.page.kind === 'ok' ? placedModules(reads.page.body) : null;
  // The sliders come inside the page answer (slider PR 1.2); one it lacks (paused, or no slide to
  // show now) leaves no gap.
  const sliders = new Map(slidersOf(reads.page.kind === 'ok' ? reads.page.body : null, media));
  const programs = planProgramsOf(reads.page.kind === 'ok' ? reads.page.body : null);
  const sliderId = (config: Json): string =>
    typeof config.sliderId === 'string' ? config.sliderId.toLowerCase() : '';
  // A page that holds a slider needs no banner to stand in for one, even while the slider shows
  // nothing (paused, or no slide now): its banners stay banners.
  const firstBannerIsHero =
    options.firstBannerIsHero !== false && !(placed ?? []).some((m) => m.module === 'slider');
  if (placed === null) {
    // No published layout is an empty home; a layout read that failed is a fault the page shows.
    return layoutReadFailed(reads.page) ? FAILED_HOME : EMPTY_HOME;
  }
  const categories = categoriesOf(reads.tree.kind === 'ok' ? reads.tree.body : null, media);
  const linked = reads.page.kind === 'ok' ? linkedOf(reads.page.body) : null;
  // A page with a stored layout: every section remembers the module it came from, and banners
  // stay apart (each sits in its own column), so the layout can place them.
  const layout = reads.page.kind === 'ok' ? pageLayoutOf(reads.page.body) : null;
  const blockPage =
    options.trackBlocks === true && reads.page.kind === 'ok'
      ? publishedPageId(reads.page.body)
      : null;
  const sections: HomeSection[] = [];
  let shownCategories: readonly Category[] = [];
  let sellers: readonly HomeSeller[] = [];
  let bannerCount = 0;
  let legacy: SlideSet | null = null;
  const showcaseViews =
    reads.views !== undefined
      ? [...reads.views]
      : reads.showcases?.kind === 'ok'
        ? showcasesOf(reads.showcases.body, categories, photo, Date.now(), {
            brandImages,
            media,
          })
        : [];
  const shownShowcases = new Set<string>();
  let shownFailedShowcases = false;
  for (const m of placed) {
    const before = sections.length;
    switch (m.module) {
      case 'banner': {
        if (firstBannerIsHero && bannerCount === 0) {
          // The first banner is the hero's stand-in; it is not drawn as a promo.
          bannerCount += 1;
          const slide = legacySlideOf(m.config, m.id, undefined, media);
          if (slide !== null) legacy = { ...emptySet('home.hero'), slides: [slide] };
          break;
        }
        const banner = bannerOf(m.config, m.id, false, media);
        if (banner === null) break;
        bannerCount += 1;
        const last = layout === null ? sections.at(-1) : undefined;
        if (last?.kind === 'promos')
          sections[sections.length - 1] = { kind: 'promos', banners: [...last.banners, banner] };
        else sections.push({ kind: 'promos', banners: [banner] });
        break;
      }
      case 'category-circles': {
        const ids = Array.isArray(m.config.categoryIds)
          ? (m.config.categoryIds as unknown[])
          : null;
        const chosen =
          ids === null
            ? categories.top
            : ids.flatMap((id) => categories.top.filter((c) => c.id === id));
        shownCategories = chosen.filter((c) => !categories.hidden.has(c.id));
        if (shownCategories.length > 0) {
          sections.push(
            m.config.shape === 'tile'
              ? { kind: 'categories', shape: 'tile' }
              : { kind: 'categories' },
          );
        } else if (reads.tree.kind === 'failed') sections.push({ kind: 'failed' });
        break;
      }
      case 'product-shelf': {
        let plan = shelfPlan(m.config, categories, linked);
        if (plan === null) break;
        if (options.skipShelfKinds?.includes(plan.kind)) break;
        if (
          plan.kind === 'bestsellers' &&
          options.bestsellersTitle !== undefined &&
          textOf(m.config.title, 80) === undefined
        ) {
          plan = { ...plan, title: options.bestsellersTitle };
        }
        const read = reads.shelves.get(plan.path);
        const cards = read?.kind === 'ok' ? cardsOf(read.body, categories.departments, photo) : [];
        if (cards.length > 0) {
          sections.push({ kind: 'products', title: plan.title, href: plan.href, products: cards });
        } else if (read?.kind === 'failed') {
          sections.push({ kind: 'failed', title: plan.title, href: plan.href });
        }
        break;
      }
      case 'sellers-near-you': {
        // Real stores only: sample stores beside real products would send buyers to shops that
        // do not exist, so an empty or failed list leaves the section out.
        const read = reads.shelves.get(storesPath(m.config));
        const stores = read?.kind === 'ok' ? storesOf(read.body) : [];
        const title = textOf(m.config.title, 80) ?? DEFAULT_TITLE.sellers;
        if (stores.length === 0) {
          if (read?.kind === 'failed') sections.push({ kind: 'failed', title, href: '/sellers' });
          break;
        }
        sellers = stores;
        sections.push({ kind: 'sellers', title, href: '/sellers' });
        break;
      }
      case 'showcase': {
        // One read answers every showcase of the page; a showcase the answer lacks leaves no gap.
        const read =
          reads.views === undefined ? reads.showcases : ({ kind: 'ok', body: null } as const);
        if (read === undefined || read.kind === 'off') break;
        if (read.kind === 'failed') {
          // One "didn't load" message for the first showcase, never one per showcase.
          if (!shownFailedShowcases) sections.push({ kind: 'failed' });
          shownFailedShowcases = true;
          break;
        }
        const id = typeof m.config.showcaseId === 'string' ? m.config.showcaseId.toLowerCase() : '';
        const view = showcaseViews.find((v) => v.id === id);
        if (view !== undefined && !shownShowcases.has(id)) {
          shownShowcases.add(id);
          sections.push({ kind: 'showcase', view });
        }
        break;
      }
      case 'slider': {
        const id = sliderId(m.config);
        const slider = sliders.get(id);
        // Each slider once per page: the API refuses a second place for it.
        if (slider !== undefined && sliders.delete(id)) sections.push({ kind: 'slider', slider });
        break;
      }
      case 'info-strip': {
        const items = stripOf(m.config);
        if (items.length > 0) {
          sections.push(
            m.config.view === 'grid'
              ? { kind: 'strip', items, view: 'grid' }
              : { kind: 'strip', items },
          );
        }
        break;
      }
      case 'text-block': {
        const section = textSectionOf(m.id, m.config);
        if (section !== null) sections.push({ kind: 'text', section });
        break;
      }
      case 'image-text': {
        const section = imageTextOf(m.id, m.config, media);
        if (section !== null) sections.push({ kind: 'text', section });
        break;
      }
      case 'faq': {
        // The questions module is one list per page; a second one is not drawn.
        const faq = faqOf(m.config);
        if (faq !== null && !sections.some((section) => section.kind === 'faq')) {
          sections.push(
            m.config.columns === 2 ? { kind: 'faq', faq, columns: 2 } : { kind: 'faq', faq },
          );
        }
        break;
      }
      case 'brand-header': {
        const header = brandHeaderOf(m.config, media);
        if (header !== null && !sections.some((section) => section.kind === 'brand')) {
          sections.push({ kind: 'brand', header });
        }
        break;
      }
      case 'tiles': {
        const tiles = tilesOf(m.config, media);
        if (tiles !== null) sections.push({ kind: 'tiles', ...tiles });
        break;
      }
      case 'plan-cards':
      case 'plan-comparison':
      case 'plan-calculator':
      case 'my-membership': {
        const section = planSectionOf(m.module, m.config, programs);
        if (section !== null) sections.push(section);
        break;
      }
      default:
        break;
    }
    for (let i = before; i < sections.length; i += 1) {
      sections[i] = {
        ...sections[i]!,
        ...(layout === null ? {} : { placement: m.id }),
        ...(blockPage === null ? {} : { block: { pageId: blockPage, placementId: m.id } }),
      };
    }
  }
  // A page without a slider: its first banner, else no hero.
  const hero = legacy;
  const top = sections[0];
  if (hero === null && top?.kind === 'slider' && options.opensPage !== false) {
    sections[0] = { ...top, first: true };
  }
  const content: HomeContent = {
    sections,
    ...(layout === null ? {} : { layout }),
    categories: shownCategories,
    sellers,
  };
  return hero === null ? content : withHero(content, hero);
}

/** A read of one public route, as `apiGet` answers it. */
export type HomeReader = (path: string, options?: ReadOptions) => Promise<ApiRead<unknown>>;

/** A shelf or the seller tiles are a part of the page: a slow one says so and the rest shows. */
export const SHELF_READ: ReadOptions = { timeoutMs: READ_TIMEOUT_MS };

/**
 * The content of any published layout of home-page modules (banner, shelves, showcases, seller
 * tiles): the home page's own, and a landing page's. `page` is the layout read; every other read
 * is made here. A page without a slider module draws its first banner as its hero.
 */
export async function loadLayoutContent(
  page: ApiRead<unknown>,
  read: HomeReader = apiGet,
  photos: () => Promise<PhotoUrl | null> = photoUrls,
  mediaOrigin: string | null = storefrontApiConfig()?.imageOrigin ?? null,
  brandPictures: () => Promise<BrandImageSource> = brandImages,
  language: string = DEFAULT_LOCALE,
  /** Count the page's modules shown and clicked: the public page only, never a preview. */
  trackBlocks = false,
): Promise<HomeContent> {
  const tree = await read(categoriesPath(language));
  if (page.kind === 'off') return SAMPLE_HOME;
  const paths = shelfPaths(page, tree);
  const showcaseIds = page.kind === 'ok' ? showcaseIdsOf(placedModules(page.body) ?? []) : [];
  const [answers, showcases] = await Promise.all([
    Promise.all(paths.map((path) => read(path, SHELF_READ))),
    showcaseIds.length === 0 ? undefined : read(showcasesPath(showcaseIds, language)),
  ]);
  const shelves = new Map(paths.map((path, i) => [path, answers[i]!]));
  return homeFrom(
    {
      page,
      tree,
      shelves,
      ...(showcases === undefined ? {} : { showcases }),
    },
    await photos(),
    mediaOrigin,
    showcases === undefined ? NO_BRAND_IMAGES : await brandPictures(),
    { trackBlocks },
  );
}

/** The home page's content: the API's when API_BASE_URL is set (never sample data), else the sample. */
export async function loadHome(
  read: HomeReader = apiGet,
  photos: () => Promise<PhotoUrl | null> = photoUrls,
  mediaOrigin: string | null = storefrontApiConfig()?.imageOrigin ?? null,
  brandPictures: () => Promise<BrandImageSource> = brandImages,
  language: string = DEFAULT_LOCALE,
): Promise<HomeContent> {
  const [page, tree] = await Promise.all([
    // Another language asks for the page's Reviewed texts and section titles (page editor PR 5.1).
    read(`storefront/pages/home${languageQuery(language)}`),
    read(categoriesPath(language)),
  ]);
  if (page.kind === 'off') return SAMPLE_HOME;
  const paths = shelfPaths(page, tree);
  const showcaseIds = page.kind === 'ok' ? showcaseIdsOf(placedModules(page.body) ?? []) : [];
  const [answers, showcases] = await Promise.all([
    Promise.all(paths.map((path) => read(path, SHELF_READ))),
    showcaseIds.length === 0 ? undefined : read(showcasesPath(showcaseIds, language)),
  ]);
  const shelves = new Map(paths.map((path, i) => [path, answers[i]!]));
  return homeFrom(
    { page, tree, shelves, ...(showcases === undefined ? {} : { showcases }) },
    await photos(),
    mediaOrigin,
    showcases === undefined ? NO_BRAND_IMAGES : await brandPictures(),
    { trackBlocks: true },
  );
}
