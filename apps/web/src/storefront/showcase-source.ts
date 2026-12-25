import { isShowcaseIconKey } from '@mondapac/ui/showcase-icons';
import { isTimeZone } from '../format/instant.ts';
import { categoryPictureUrl, isCategoryPicturePath } from './category-picture.ts';
import { languageCodeOf } from './language-query.ts';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { logoOf, type BrandImageSource } from './brands.ts';
import { cardOf, isObject, safeHref, textOf } from './home-source.ts';
import type { PhotoUrl } from './photos.ts';
import type {
  ShowcaseCard,
  ShowcaseColour,
  ShowcaseContent,
  ShowcaseLayout,
  ShowcaseTile,
  ShowcaseView,
} from './types.ts';

// The buyer site's read of the showcases of a page (`GET search/showcases?ids=...`, showcases
// phase 1 PR 3). One request answers every showcase of the page: its title, layout, colours, card
// switches and cards. Nothing here is trusted: each field is checked and a showcase with anything
// out of shape is left out whole (never drawn in part). A showcase the answer does not hold (not
// live, paused, ended, too few products) leaves no gap: the page simply has no section for it.
// The countdown and the percent off come only from facts the API sends (the special's real end and
// the regular price the was-price rule allows); nothing is worked out here from a clock or a guess.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The most showcases one page asks for (the API's limit). */
export const MAX_SHOWCASES_PER_PAGE = 8;
/** The most cards a showcase draws. */
const MAX_CARDS = 24;
const HEX = /^#[0-9a-f]{6}$/iu;

/** The layouts each content draws (the API enforces the same pairs on save). */
const LAYOUTS: Readonly<Record<ShowcaseContent, ReadonlySet<string>>> = {
  product: new Set(['carousel', 'grid', 'ranked-list', 'deal-band']),
  brand: new Set(['tile-row']),
  category: new Set(['tile-row', 'grid']),
};
/** The most tiles a showcase draws (the design allows 4 to 16; brand cards take at most 24). */
const MAX_TILES = 24;
const SLUG = /^[a-z0-9-]{1,120}$/u;
const PRESETS: ReadonlySet<string> = new Set(['plain', 'framed', 'soft', 'brand', 'deal', 'dark']);

/** The ids of the showcase modules of a page, in page order, without repeats (at most 8). */
export function showcaseIdsOf(
  placed: readonly {
    readonly module: string;
    readonly config: Readonly<Record<string, unknown>>;
  }[],
): string[] {
  const ids: string[] = [];
  for (const m of placed) {
    const id = m.module === 'showcase' ? m.config.showcaseId : undefined;
    if (typeof id !== 'string' || !UUID.test(id)) continue;
    const lower = id.toLowerCase();
    if (!ids.includes(lower)) ids.push(lower);
  }
  return ids.slice(0, MAX_SHOWCASES_PER_PAGE);
}

/**
 * The path of the one read a page makes for its showcases. Another language asks for the admin's
 * own titles in it: the API answers a Reviewed translation, else the English (showcases phase 2).
 */
export const showcasesPath = (
  ids: readonly string[],
  language: string = DEFAULT_LOCALE,
): string => {
  const code = languageCodeOf(language);
  return (
    `search/showcases?ids=${ids.map(encodeURIComponent).join(',')}` +
    (code === null ? '' : `&language=${code}`)
  );
};

/** What the tiles need to draw: where brand logos and category pictures are served from. */
export interface ShowcaseTileSources {
  readonly brandImages: BrandImageSource;
  /** The media origin (`STOREFRONT_IMAGE_ORIGIN`); a category picture must come from it. */
  readonly media: string | null;
}

// Not built from `brands.ts` at load: that module and home-source import each other.
const NO_TILE_SOURCES: ShowcaseTileSources = { brandImages: () => undefined, media: null };

/** What the automatic title and link need from the live category tree. */
export interface ShowcaseLookups {
  readonly departments: ReadonlyMap<string, string>;
  readonly slugs: ReadonlyMap<string, string>;
  readonly names: ReadonlyMap<string, string>;
}

const SOURCE_TITLE: Readonly<Record<string, string>> = {
  specials: 'Special prices',
  bestsellers: 'Best sellers',
  'for-you': 'Picked for you',
  'recently-viewed': 'Recently viewed',
  'new-arrivals': 'New arrivals',
  'top-rated': 'Top rated',
  similar: 'Similar products',
  'same-brand': 'More from this brand',
  'same-seller': 'More from this seller',
  'bought-together': 'Usually bought together',
};
const SOURCE_LINK: Readonly<Record<string, string>> = {
  specials: '/offers',
  bestsellers: '/best-sellers',
  'new-arrivals': '/new',
};

function colourOf(raw: unknown): ShowcaseColour {
  if (!isObject(raw)) return { preset: 'plain' };
  if (typeof raw.preset === 'string' && PRESETS.has(raw.preset)) {
    return { preset: raw.preset as 'plain' };
  }
  if (
    raw.preset === 'custom' &&
    typeof raw.background === 'string' &&
    typeof raw.text === 'string' &&
    HEX.test(raw.background) &&
    HEX.test(raw.text)
  ) {
    return { preset: 'custom', background: raw.background, text: raw.text };
  }
  return { preset: 'plain' };
}

function toggle(card: unknown, key: string): boolean {
  // An answer without the switches shows the details; only an explicit false hides one.
  return !(isObject(card) && card[key] === false);
}

/** The automatic title and "Show all" of a brand or category showcase. */
function tileTitleAndLink(
  content: 'brand' | 'category',
  source: Readonly<Record<string, unknown>>,
  lookups: ShowcaseLookups,
): {
  readonly title: string;
  readonly titleKey?: NonNullable<ShowcaseView['titleKey']>;
  readonly href?: string;
} {
  if (content === 'brand') return { title: 'Shop by brand', titleKey: 'brands', href: '/brands' };
  // Subcategories of one category: the title is that category's name and "Show all" opens it.
  const parent = typeof source.categoryId === 'string' ? source.categoryId : undefined;
  const slug = parent === undefined ? undefined : lookups.slugs.get(parent);
  const name = parent === undefined ? undefined : lookups.names.get(parent);
  if (name !== undefined) {
    return { title: name, ...(slug === undefined ? {} : { href: `/c/${slug}` }) };
  }
  return { title: 'Shop by category', titleKey: 'categories' };
}

function titleAndLink(
  source: Readonly<Record<string, unknown>>,
  lookups: ShowcaseLookups,
): {
  readonly title: string;
  readonly titleKey?: NonNullable<ShowcaseView['titleKey']>;
  readonly href?: string;
} {
  const kind = typeof source.kind === 'string' ? source.kind : '';
  const categoryId = typeof source.categoryId === 'string' ? source.categoryId : undefined;
  if (kind === 'category' && categoryId !== undefined) {
    const slug = lookups.slugs.get(categoryId);
    return {
      title: lookups.names.get(categoryId) ?? 'Featured products',
      ...(slug === undefined ? {} : { href: `/c/${slug}` }),
    };
  }
  const link = SOURCE_LINK[kind];
  const titleKey: NonNullable<ShowcaseView['titleKey']> =
    kind === 'specials' ||
    kind === 'bestsellers' ||
    kind === 'new-arrivals' ||
    kind === 'top-rated' ||
    kind === 'for-you' ||
    kind === 'recently-viewed' ||
    kind === 'similar' ||
    kind === 'same-brand' ||
    kind === 'same-seller' ||
    kind === 'bought-together'
      ? kind
      : 'featured';
  return {
    title: SOURCE_TITLE[kind] ?? 'Featured products',
    titleKey,
    ...(link === undefined ? {} : { href: link }),
  };
}

/**
 * A category picture: the API's own picture path (served from the media origin), a site path, or an
 * https file on the media origin; nothing else is drawn.
 */
function categoryImageOf(value: unknown, media: string | null): string | undefined {
  if (isCategoryPicturePath(value)) return categoryPictureUrl(value, media);
  const href = safeHref(value);
  if (href === undefined) return undefined;
  if (href.startsWith('/')) return href;
  return media !== null && href.startsWith(`${media}/`) ? href : undefined;
}

/**
 * The tiles of a brand or category showcase. Each tile is checked on its own and one with anything
 * out of shape is dropped; the link and the logo URL are built here from the slug and image id.
 */
function tilesOf(
  raw: unknown,
  content: 'brand' | 'category',
  sources: ShowcaseTileSources,
): ShowcaseTile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const tiles: ShowcaseTile[] = [];
  for (const row of (raw as unknown[]).slice(0, MAX_TILES)) {
    if (!isObject(row) || typeof row.id !== 'string' || !UUID.test(row.id)) continue;
    const name = textOf(row.name, 120);
    if (name === undefined || typeof row.slug !== 'string' || !SLUG.test(row.slug)) continue;
    const id = row.id.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    if (content === 'brand') {
      const logo = logoOf(row.logoImageId, row.logoAlt, sources.brandImages);
      tiles.push({
        id,
        name,
        href: `/brands/${row.slug}`,
        ...(logo === undefined ? {} : { logo }),
      });
    } else {
      const imageUrl = categoryImageOf(row.imageUrl, sources.media);
      tiles.push({
        id,
        name,
        href: `/c/${row.slug}`,
        code: row.slug,
        ...(imageUrl === undefined ? {} : { imageUrl }),
      });
    }
  }
  return tiles;
}

function hrefOf(showAll: unknown, automatic: string | undefined): string | undefined {
  if (!isObject(showAll)) return automatic;
  if (showAll.kind === 'off') return undefined;
  if (showAll.kind === 'path') {
    // Internal pages only: a link to another site is never offered here.
    const path = safeHref(showAll.path);
    return path !== undefined && path.startsWith('/') ? path : undefined;
  }
  return automatic;
}

function cardsOf(
  items: unknown,
  ranked: boolean,
  lookups: ShowcaseLookups,
  photo: PhotoUrl | null,
): ShowcaseCard[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const cards: ShowcaseCard[] = [];
  for (const item of (items as unknown[]).slice(0, MAX_CARDS)) {
    if (!isObject(item)) continue;
    const special = isObject(item.special) ? item.special : null;
    const endsAt =
      special !== null &&
      typeof special.endsAt === 'string' &&
      !Number.isNaN(Date.parse(special.endsAt))
        ? special.endsAt
        : undefined;
    const sale = isObject(item.sale) ? item.sale : null;
    const saleEndsAt =
      sale !== null && typeof sale.endsAt === 'string' && !Number.isNaN(Date.parse(sale.endsAt))
        ? sale.endsAt
        : undefined;
    // The shelf card reads `regularPrice` and `specialEndsAt`; a showcase item nests them in `special`.
    const card = cardOf(
      {
        ...item,
        ...(special === null ? {} : { regularPrice: special.regularPrice }),
        ...(endsAt === undefined ? {} : { specialEndsAt: endsAt }),
        ...(typeof item.cartVariantId === 'string' ? { variantId: item.cartVariantId } : {}),
      },
      lookups.departments,
      photo,
    );
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    const rank =
      ranked && typeof item.rank === 'number' && Number.isInteger(item.rank) && item.rank >= 1
        ? item.rank
        : undefined;
    const rating =
      isObject(item.rating) &&
      typeof item.rating.average === 'number' &&
      typeof item.rating.count === 'number' &&
      item.rating.count >= 1 &&
      item.rating.average >= 0 &&
      item.rating.average <= 5
        ? { average: item.rating.average, count: Math.floor(item.rating.count) }
        : undefined;
    // The shown price ends with the special or with the sale on it, whichever is first.
    const ends = [endsAt, ...(card.cartPrice === undefined ? [] : [saleEndsAt])]
      .filter((end) => end !== undefined)
      .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0];
    cards.push({
      ...card,
      ...(rank === undefined ? {} : { rank }),
      ...(ends === undefined || card.price === undefined ? {} : { specialEndsAt: ends }),
      ...(rating === undefined ? {} : { rating }),
    });
  }
  return cards;
}

/**
 * The showcases of an answer, in the order the API gave (the order of the page, which the API's
 * page de-duplication follows). A showcase that is not a product showcase in a layout drawn today
 * (Tile row waits for brand and category content), or whose cards are all unusable, is left out.
 */
export function showcasesOf(
  body: unknown,
  lookups: ShowcaseLookups,
  photo: PhotoUrl | null = null,
  /** The server's clock (ms) when the page was drawn, unless the answer carries its own. */
  serverNow?: number,
  tileSources: ShowcaseTileSources = NO_TILE_SOURCES,
): ShowcaseView[] {
  if (!isObject(body) || !Array.isArray(body.showcases)) return [];
  const views: ShowcaseView[] = [];
  // An answer that carries the API's own clock (`now`) and the Market's zone (`timeZone`) wins.
  const answerNow = typeof body.now === 'string' ? Date.parse(body.now) : Number.NaN;
  const now = Number.isNaN(answerNow) ? serverNow : answerNow;
  const timeZone =
    typeof body.timeZone === 'string' && isTimeZone(body.timeZone) ? body.timeZone : undefined;
  for (const raw of body.showcases as unknown[]) {
    if (!isObject(raw) || typeof raw.id !== 'string' || !UUID.test(raw.id)) continue;
    const content =
      raw.content === 'product' || raw.content === 'brand' || raw.content === 'category'
        ? raw.content
        : undefined;
    if (content === undefined || typeof raw.layout !== 'string') continue;
    if (!LAYOUTS[content].has(raw.layout)) continue;
    const layout = raw.layout as ShowcaseLayout;
    const source = isObject(raw.source) ? raw.source : {};
    const auto =
      content === 'product'
        ? titleAndLink(source, lookups)
        : tileTitleAndLink(content, source, lookups);
    // Rank numbers only on a ranked list built from its own source (never the fallback's).
    const ranked = layout === 'ranked-list' && raw.ranked === true && raw.from !== 'fallback';
    const items = content === 'product' ? cardsOf(raw.items, ranked, lookups, photo) : [];
    const tiles = content === 'product' ? [] : tilesOf(raw.tiles, content, tileSources);
    // A personal source comes with no cards in the shared answer: kept as a place to fill.
    const personal =
      raw.personal === true &&
      content === 'product' &&
      (layout === 'carousel' || layout === 'grid');
    // A showcase with nothing to draw leaves no gap (the API omits one under its minimum too).
    if (items.length === 0 && tiles.length === 0 && !personal) continue;
    const rows =
      typeof raw.rows === 'number' && Number.isInteger(raw.rows) && raw.rows >= 1 && raw.rows <= 3
        ? raw.rows
        : 1;
    // A name outside the catalogue (retired, or never known) draws no icon.
    const icon = isShowcaseIconKey(raw.icon) ? raw.icon : undefined;
    const subtitle = textOf(raw.subtitle, 120);
    const href = hrefOf(raw.showAll, auto.href);
    const devices = raw.devices === 'phone' || raw.devices === 'desktop' ? raw.devices : 'all';
    views.push({
      id: raw.id.toLowerCase(),
      content,
      layout,
      title: textOf(raw.title, 80) ?? auto.title,
      ...(textOf(raw.title, 80) === undefined && auto.titleKey !== undefined
        ? { titleKey: auto.titleKey }
        : {}),
      ...(subtitle === undefined ? {} : { subtitle }),
      ...(icon === undefined ? {} : { icon }),
      ...(href === undefined ? {} : { href }),
      rows,
      colour: colourOf(raw.colour),
      compact: raw.cardSize === 'compact',
      devices,
      card: {
        discountBadge: toggle(raw.card, 'discountBadge'),
        timeLeft: toggle(raw.card, 'timeLeft'),
        rating: toggle(raw.card, 'rating'),
        addToCart: toggle(raw.card, 'addToCart'),
        ...(now === undefined ? {} : { serverNow: now }),
        ...(timeZone === undefined ? {} : { timeZone }),
      },
      items,
      tiles,
      ...(personal ? { personal: true as const } : {}),
      ...(typeof source.kind === 'string' ? { sourceKind: source.kind } : {}),
      ...(raw.from === 'fallback' ? { fromFallback: true as const } : {}),
      ...(raw.hideWhenSoldOut === true ? { hideWhenSoldOut: true as const } : {}),
    });
  }
  return views;
}
