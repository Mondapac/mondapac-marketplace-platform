import type { Temporal } from '@mondapac/shared-kernel';
import {
  at,
  closedObject,
  isRecord,
  list,
  oneOf,
  problem,
  sitePath,
  text,
  uuid,
  wholeNumber,
  type Problems,
} from './fields';
import { parseRecurrence, recurrenceSlotAt, type ShowcaseRecurrence } from './showcase-recurrence';

// Showcases («ویترین», design v5, john's «ساخت» 22 Dec 2026): one storefront library of product,
// brand and category displays, each set up once in the admin CMS and placed on one or more pages.
// A page only holds a `showcase` module with the showcase's id; what it shows (source, filters,
// layout, colour, card details) is the showcase's own live version. This file is the closed
// settings schema, the derived status and the checks that stop a publish. No product, price or
// rank is decided here: search builds the products from the live version (phase 1 PR 3), ordering
// gives only ranks (offer_sales_ranks), and the buyer site draws the layout.

export const SHOWCASE_CONTENTS = ['product', 'brand', 'category'] as const;
export type ShowcaseContent = (typeof SHOWCASE_CONTENTS)[number];

export const STORED_SHOWCASE_STATES = ['draft', 'live', 'paused', 'archived'] as const;
export type StoredShowcaseState = (typeof STORED_SHOWCASE_STATES)[number];

/** The status an admin sees: the stored state, with the window applied to a live showcase. */
export type ShowcaseStatus = 'draft' | 'scheduled' | 'live' | 'ended' | 'paused' | 'archived';

export const SHOWCASE_LAYOUTS = [
  'carousel',
  'grid',
  'ranked-list',
  'deal-band',
  'tile-row',
] as const;
export type ShowcaseLayout = (typeof SHOWCASE_LAYOUTS)[number];

/** The windows of the sales ranks (ordering.offer_sales_ranks): 24 hours, 7 and 30 days. */
export const RANK_WINDOWS = ['24h', '7d', '30d'] as const;
export type RankWindow = (typeof RANK_WINDOWS)[number];

export const PRODUCT_SOURCES = [
  'specials',
  'bestsellers',
  'new-arrivals',
  'top-rated',
  'category',
  'brand',
  'seller',
  'chosen',
  'page-context',
  'for-you',
  'recently-viewed',
  'similar',
  'same-brand',
  'same-seller',
  'bought-together',
  'picked',
] as const;
/**
 * The personal product sources (showcases phase 5, design section 8): filled for one buyer from
 * the existing personal shelves ("for you", "recently viewed"), only with that buyer's consent,
 * through search's own personal showcase route. The public answer and its shared cache never hold
 * their products: they carry the presentation only.
 */
export const PERSONAL_SOURCES = ['for-you', 'recently-viewed'] as const;
export type PersonalSourceKind = (typeof PERSONAL_SOURCES)[number];
export const isPersonalSource = (kind: string): kind is PersonalSourceKind =>
  (PERSONAL_SOURCES as readonly string[]).includes(kind);
/**
 * The sources related to the open product (related products design v2, section 3; group "Related
 * to this product" in the editor): products like it, from its brand, from the seller of its
 * featured offer, products bought with it, and (phase 5) the products an admin picked for it on the
 * product form (`picked`, catalog.product_links). They are filled only for the product a buyer has
 * open (search reads its brand, seller and facets itself, never from the browser), so a showcase
 * that uses one, as its source or its fallback, is placed only on the product page.
 */
export const RELATED_SOURCES = [
  'similar',
  'same-brand',
  'same-seller',
  'bought-together',
  'picked',
] as const;
export type RelatedSourceKind = (typeof RELATED_SOURCES)[number];
export const isRelatedSource = (kind: string): kind is RelatedSourceKind =>
  (RELATED_SOURCES as readonly string[]).includes(kind);
/** The template whose page shows one product: the only one a related showcase is placed on. */
export const RELATED_TEMPLATE_KEY = 'system.product';
/** Whether a config's source or fallback is a related source (it needs the product page). */
export const usesRelatedSource = (config: ShowcaseConfig): boolean =>
  isRelatedSource(config.source.kind) ||
  (config.fallback !== null && isRelatedSource(config.fallback.source.kind));
/** The layouts a personal source takes: no ranks, no deal band (it has no shared special end). */
export const PERSONAL_LAYOUTS = ['carousel', 'grid'] as const;
export const BRAND_SOURCES = ['chosen', 'bestselling'] as const;
export const CATEGORY_SOURCES = ['chosen', 'subcategories', 'bestselling'] as const;
export type SourceKind =
  | (typeof PRODUCT_SOURCES)[number]
  | (typeof BRAND_SOURCES)[number]
  | (typeof CATEGORY_SOURCES)[number];

/** Every source kind any content takes (the `source_kind` column's CHECK). */
export const SOURCE_KINDS: readonly SourceKind[] = [
  ...new Set<SourceKind>([...PRODUCT_SOURCES, ...BRAND_SOURCES, ...CATEGORY_SOURCES]),
];

export const SHOWCASE_ORDERS = ['source', 'ending-soonest', 'cheapest', 'newest'] as const;
/** The icon keys of a showcase head; the admin's picker and the storefront draw the same list (packages/ui showcase-icons). */
export const SHOWCASE_ICONS = [
  'none',
  'flame',
  'percent',
  'star',
  'new',
  'brand',
  'heart',
  'gift',
  'truck',
  'clock',
  'thumb-up',
  'seal',
  'box',
  'meals',
  'bakery',
  'dairy',
  'produce',
  'meat',
  'poultry',
  'pantry',
  'spices',
] as const;
export const COLOUR_PRESETS = ['plain', 'framed', 'soft', 'brand', 'deal', 'dark'] as const;
export const CARD_SIZES = ['regular', 'compact'] as const;
export const SHOWCASE_DEVICES = ['all', 'phone', 'desktop'] as const;
export const CARD_DETAILS = [
  'discountBadge',
  'wasPrice',
  'timeLeft',
  'rating',
  'sellerName',
  'addToCart',
  'fewLeft',
] as const;
export type CardDetail = (typeof CARD_DETAILS)[number];

/** The item lists of a version, kept as rows of `showcase_version_items` (real rows, not JSON). */
export const ITEM_ROLES = ['chosen', 'pinned', 'excluded'] as const;
export type ItemRole = (typeof ITEM_ROLES)[number];

export const TITLE_MAX = 80;
export const SUBTITLE_MAX = 120;
export const INTERNAL_NAME_MAX = 80;
/** Products a showcase shows: 4 to 24; categories 4 to 16 (the home category strip's range). */
export const PRODUCT_LIMITS = { min: 4, max: 24 } as const;
export const CATEGORY_LIMITS = { min: 4, max: 16 } as const;
export const MAX_PINNED = 6;
export const MAX_EXCLUDED = 200;
export const MAX_ROWS = 3;
/** At most this many versions per showcase (the database's CHECK); a copy starts a new one. */
export const MAX_VERSIONS_PER_SHOWCASE = 500;
/** The JSON of one version's settings, at most (the database's CHECK says the same). */
export const MAX_CONFIG_BYTES = 16 * 1024;
/** A page version holds at most this many showcases (john's design, section 6). */
export const MAX_SHOWCASES_PER_PAGE = 8;
/** WCAG 2.2 AA: body text 4.5:1. Buttons, arrows and the focus ring use the text colour. */
export const MIN_TEXT_CONTRAST = 4.5;

export type ProductSource =
  | {
      readonly kind:
        | 'specials'
        | 'new-arrivals'
        | 'top-rated'
        | 'chosen'
        | 'page-context'
        | PersonalSourceKind
        | RelatedSourceKind;
    }
  | { readonly kind: 'bestsellers'; readonly window: RankWindow }
  | {
      readonly kind: 'category';
      readonly categoryId: string;
      readonly includeSubcategories: boolean;
    }
  | { readonly kind: 'brand'; readonly brandId: string }
  | { readonly kind: 'seller'; readonly sellerId: string };
export type BrandSource =
  { readonly kind: 'chosen' } | { readonly kind: 'bestselling'; readonly window: RankWindow };
export type CategorySource =
  | { readonly kind: 'chosen' }
  | { readonly kind: 'subcategories'; readonly categoryId: string }
  | { readonly kind: 'bestselling'; readonly window: RankWindow };
export type ShowcaseSource = ProductSource | BrandSource | CategorySource;

export interface ProductFilters {
  readonly categoryId: string | null;
  readonly includeSubcategories: boolean;
  readonly brandId: string | null;
  readonly sellerId: string | null;
  /** Minor units of the Market's currency, both inclusive. */
  readonly priceMin: number | null;
  readonly priceMax: number | null;
  readonly specialsOnly: boolean;
  readonly inStockOnly: boolean;
}

export type ShowAllLink =
  | { readonly kind: 'auto' }
  | { readonly kind: 'off' }
  | { readonly kind: 'path'; readonly path: string };

export type ShowcaseColour =
  | { readonly preset: (typeof COLOUR_PRESETS)[number] }
  | {
      readonly preset: 'custom';
      /** `#RRGGBB`, upper case. */
      readonly background: string;
      /** `auto` (black or white, whichever reads better) or `#RRGGBB`. */
      readonly text: string;
    };

export interface ShowcaseFallback {
  readonly source: ProductSource;
  /** Null: the fallback source's automatic title. */
  readonly title: string | null;
}

/** The settings of one version (stored as `showcase_versions.config`; items are rows). */
export interface ShowcaseConfig {
  /** Null: the source's automatic title (from the site's own translated texts). */
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly icon: (typeof SHOWCASE_ICONS)[number];
  readonly showAll: ShowAllLink;
  readonly source: ShowcaseSource;
  /** Product content only; null otherwise. */
  readonly filters: ProductFilters | null;
  readonly order: (typeof SHOWCASE_ORDERS)[number];
  readonly limit: number;
  /** Fewer than this many items found: the fallback shows, or the showcase is hidden. */
  readonly minimum: number;
  readonly perSellerLimit: number | null;
  readonly fallback: ShowcaseFallback | null;
  readonly layout: ShowcaseLayout;
  /** Grid and ranked list: 1 to 3 rows; null for the others. */
  readonly rows: number | null;
  readonly colour: ShowcaseColour;
  readonly cardSize: (typeof CARD_SIZES)[number];
  /** Product content only: which details a card shows. Price and "Including GST" always show. */
  readonly card: Readonly<Record<CardDetail, boolean>> | null;
  readonly devices: (typeof SHOWCASE_DEVICES)[number];
  /**
   * Related sources only (absent otherwise): hide the row while no seller has the open product in
   * stock (design section 5.1.1). Always on for "bought together": there is nothing to add to.
   */
  readonly hideWhenSoldOut?: boolean;
}

export interface ShowcaseItems {
  readonly chosen: readonly string[];
  readonly pinned: readonly string[];
  readonly excluded: readonly string[];
}

export const NO_ITEMS: ShowcaseItems = Object.freeze({ chosen: [], pinned: [], excluded: [] });

type Parsed<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problems: Problems };

const LAYOUTS_BY_CONTENT: Readonly<Record<ShowcaseContent, readonly ShowcaseLayout[]>> = {
  product: ['carousel', 'grid', 'ranked-list', 'deal-band'],
  brand: ['tile-row'],
  category: ['tile-row', 'grid'],
};

const limitsOf = (content: ShowcaseContent) =>
  content === 'category' ? CATEGORY_LIMITS : PRODUCT_LIMITS;

const CONFIG_KEYS = [
  'title',
  'subtitle',
  'icon',
  'showAll',
  'source',
  'filters',
  'order',
  'limit',
  'minimum',
  'perSellerLimit',
  'fallback',
  'layout',
  'rows',
  'colour',
  'cardSize',
  'card',
  'devices',
  'hideWhenSoldOut',
] as const;

const DRAFT_KEYS = [
  'internalName',
  'config',
  'chosen',
  'pinned',
  'excluded',
  'window',
  'updatedAt',
] as const;

/** The settings a new showcase starts with: nothing that needs a choice the admin has not made. */
export function defaultConfig(content: ShowcaseContent): ShowcaseConfig {
  const base = {
    title: null,
    subtitle: null,
    icon: 'none' as const,
    showAll: { kind: 'auto' } as const,
    order: 'source' as const,
    perSellerLimit: null,
    fallback: null,
    colour: { preset: 'plain' } as const,
    cardSize: 'regular' as const,
    devices: 'all' as const,
  };
  if (content === 'product') {
    return {
      ...base,
      source: { kind: 'bestsellers', window: '30d' },
      filters: defaultFilters(),
      limit: 12,
      minimum: 4,
      layout: 'carousel',
      rows: null,
      card: Object.fromEntries(CARD_DETAILS.map((key) => [key, true])) as Record<
        CardDetail,
        boolean
      >,
    };
  }
  return {
    ...base,
    source: { kind: 'chosen' },
    filters: null,
    limit: content === 'category' ? 8 : 12,
    minimum: 4,
    layout: 'tile-row',
    rows: null,
    card: null,
  };
}

const defaultFilters = (): ProductFilters => ({
  categoryId: null,
  includeSubcategories: true,
  brandId: null,
  sellerId: null,
  priceMin: null,
  priceMax: null,
  specialsOnly: false,
  inStockOnly: true,
});

function bool(problems: Problems, path: string, value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') problem(problems, path, 'type');
  return value === true;
}

function optionalUuid(problems: Problems, path: string, value: unknown): string | null {
  return value === undefined || value === null ? null : uuid(problems, path, value);
}

function windowOf(problems: Problems, path: string, value: unknown): RankWindow | null {
  return oneOf(problems, path, value, RANK_WINDOWS);
}

function extra(problems: Problems, path: string, value: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (value[key] !== undefined) problem(problems, at(path, key), 'unknown-field');
  }
}

/** One source of the given content; `fallback` refuses the sources a fallback cannot be. */
function sourceOf(
  problems: Problems,
  path: string,
  value: unknown,
  content: ShowcaseContent,
  fallback = false,
): ShowcaseSource | null {
  if (
    !closedObject(problems, path, value, [
      'kind',
      'window',
      'categoryId',
      'brandId',
      'sellerId',
      'includeSubcategories',
    ])
  ) {
    return null;
  }
  const kinds: readonly string[] =
    content === 'product'
      ? fallback
        ? PRODUCT_SOURCES.filter(
            // A fallback never claims "bought together": that title is for real pairs only.
            (kind) =>
              kind !== 'chosen' &&
              kind !== 'page-context' &&
              kind !== 'bought-together' &&
              !isPersonalSource(kind),
          )
        : PRODUCT_SOURCES
      : content === 'brand'
        ? BRAND_SOURCES
        : CATEGORY_SOURCES;
  const kind = oneOf(problems, at(path, 'kind'), value.kind, kinds);
  if (kind === null) return null;
  const all = ['window', 'categoryId', 'brandId', 'sellerId', 'includeSubcategories'];
  const only = (...keys: string[]) =>
    extra(
      problems,
      path,
      value,
      all.filter((key) => !keys.includes(key)),
    );
  switch (kind) {
    case 'bestsellers':
    case 'bestselling': {
      only('window');
      const window = windowOf(problems, at(path, 'window'), value.window);
      return window === null ? null : { kind, window };
    }
    case 'category': {
      only('categoryId', 'includeSubcategories');
      const categoryId = uuid(problems, at(path, 'categoryId'), value.categoryId);
      const includeSubcategories = bool(
        problems,
        at(path, 'includeSubcategories'),
        value.includeSubcategories,
        true,
      );
      return categoryId === null ? null : { kind, categoryId, includeSubcategories };
    }
    case 'subcategories': {
      only('categoryId');
      const categoryId = uuid(problems, at(path, 'categoryId'), value.categoryId);
      return categoryId === null ? null : { kind, categoryId };
    }
    case 'brand': {
      only('brandId');
      const brandId = uuid(problems, at(path, 'brandId'), value.brandId);
      return brandId === null ? null : { kind, brandId };
    }
    case 'seller': {
      only('sellerId');
      const sellerId = uuid(problems, at(path, 'sellerId'), value.sellerId);
      return sellerId === null ? null : { kind, sellerId };
    }
    default:
      only();
      return { kind } as ShowcaseSource;
  }
}

function filtersOf(problems: Problems, path: string, value: unknown): ProductFilters | null {
  if (value === undefined || value === null) return defaultFilters();
  const keys = Object.keys(defaultFilters());
  if (!closedObject(problems, path, value, keys)) return null;
  const price = (key: 'priceMin' | 'priceMax') =>
    value[key] === undefined || value[key] === null
      ? null
      : wholeNumber(problems, at(path, key), value[key], 0, 100_000_000);
  const filters: ProductFilters = {
    categoryId: optionalUuid(problems, at(path, 'categoryId'), value.categoryId),
    includeSubcategories: bool(
      problems,
      at(path, 'includeSubcategories'),
      value.includeSubcategories,
      true,
    ),
    brandId: optionalUuid(problems, at(path, 'brandId'), value.brandId),
    sellerId: optionalUuid(problems, at(path, 'sellerId'), value.sellerId),
    priceMin: price('priceMin'),
    priceMax: price('priceMax'),
    specialsOnly: bool(problems, at(path, 'specialsOnly'), value.specialsOnly, false),
    inStockOnly: bool(problems, at(path, 'inStockOnly'), value.inStockOnly, true),
  };
  if (
    filters.priceMin !== null &&
    filters.priceMax !== null &&
    filters.priceMin > filters.priceMax
  ) {
    problem(problems, at(path, 'priceMax'), 'range');
  }
  return filters;
}

const HEX = /^#[0-9A-Fa-f]{6}$/u;

function colourOf(problems: Problems, path: string, value: unknown): ShowcaseColour | null {
  if (value === undefined) return { preset: 'plain' };
  if (!closedObject(problems, path, value, ['preset', 'background', 'text'])) return null;
  const preset = oneOf(problems, at(path, 'preset'), value.preset, [
    ...COLOUR_PRESETS,
    'custom',
  ] as const);
  if (preset === null) return null;
  if (preset !== 'custom') {
    extra(problems, path, value, ['background', 'text']);
    return { preset };
  }
  // Only `#RRGGBB` reaches the buyer site: never CSS text (Hassan's review).
  const background =
    typeof value.background === 'string' && HEX.test(value.background)
      ? value.background.toUpperCase()
      : null;
  if (background === null) {
    problem(
      problems,
      at(path, 'background'),
      value.background === undefined ? 'required' : 'format',
    );
  }
  const rawText = value.text === undefined ? 'auto' : value.text;
  const textColour =
    rawText === 'auto'
      ? 'auto'
      : typeof rawText === 'string' && HEX.test(rawText)
        ? rawText.toUpperCase()
        : null;
  if (textColour === null) problem(problems, at(path, 'text'), 'format');
  return background === null || textColour === null
    ? null
    : { preset: 'custom', background, text: textColour };
}

function showAllOf(problems: Problems, path: string, value: unknown): ShowAllLink | null {
  if (value === undefined) return { kind: 'auto' };
  if (!closedObject(problems, path, value, ['kind', 'path'])) return null;
  const kind = oneOf(problems, at(path, 'kind'), value.kind, ['auto', 'off', 'path'] as const);
  if (kind === 'path') {
    // Internal pages only (design section 7): a site path, never another site.
    if (typeof value.path !== 'string' || !sitePath(value.path)) {
      problem(problems, at(path, 'path'), value.path === undefined ? 'required' : 'format');
      return null;
    }
    return { kind, path: value.path };
  }
  if (kind !== null) extra(problems, path, value, ['path']);
  return kind === null ? null : { kind };
}

function cardOf(
  problems: Problems,
  path: string,
  value: unknown,
): Record<CardDetail, boolean> | null {
  const out = Object.fromEntries(CARD_DETAILS.map((key) => [key, true])) as Record<
    CardDetail,
    boolean
  >;
  if (value === undefined) return out;
  if (!closedObject(problems, path, value, CARD_DETAILS)) return null;
  for (const key of CARD_DETAILS) out[key] = bool(problems, at(path, key), value[key], true);
  return out;
}

/**
 * Checks one version's settings for a showcase of `content`, answered normalised. Settings that
 * do not belong to the content or layout are refused, never stored and ignored: the form hides
 * them, and the server agrees (design section 5, «ساده ماندن فرم»).
 */
export function parseConfig(
  content: ShowcaseContent,
  value: unknown,
  path = 'config',
): Parsed<ShowcaseConfig> {
  const problems: Problems = [];
  if (!closedObject(problems, path, value, CONFIG_KEYS)) return { ok: false, problems };
  const product = content === 'product';
  const limits = limitsOf(content);

  const title =
    value.title === null ? null : text(problems, at(path, 'title'), value.title, TITLE_MAX, true);
  const subtitle =
    value.subtitle === null
      ? null
      : text(problems, at(path, 'subtitle'), value.subtitle, SUBTITLE_MAX, true);
  const icon =
    value.icon === undefined
      ? 'none'
      : oneOf(problems, at(path, 'icon'), value.icon, SHOWCASE_ICONS);
  const showAll = showAllOf(problems, at(path, 'showAll'), value.showAll);
  const source = sourceOf(problems, at(path, 'source'), value.source, content);
  const layout = oneOf(problems, at(path, 'layout'), value.layout, LAYOUTS_BY_CONTENT[content]);

  let filters: ProductFilters | null = null;
  if (product) filters = filtersOf(problems, at(path, 'filters'), value.filters);
  else if (value.filters !== undefined && value.filters !== null)
    problem(problems, at(path, 'filters'), 'not-allowed');

  const order =
    value.order === undefined
      ? 'source'
      : oneOf(problems, at(path, 'order'), value.order, SHOWCASE_ORDERS);
  if (order !== null && order !== 'source') {
    if (!product) problem(problems, at(path, 'order'), 'not-allowed');
    // A ranked list keeps the rank order: pins and other orders never change a rank.
    else if (layout === 'ranked-list') problem(problems, at(path, 'order'), 'not-allowed');
    // Ending soonest needs an end: only specials have one.
    else if (
      order === 'ending-soonest' &&
      source?.kind !== 'specials' &&
      filters?.specialsOnly !== true
    ) {
      problem(problems, at(path, 'order'), 'needs-specials');
    }
  }

  const limit = wholeNumber(
    problems,
    at(path, 'limit'),
    value.limit === undefined ? 12 : value.limit,
    limits.min,
    limits.max,
  );
  const minimum =
    limit === null
      ? null
      : wholeNumber(
          problems,
          at(path, 'minimum'),
          value.minimum === undefined ? Math.min(4, limit) : value.minimum,
          1,
          limit,
        );
  let perSellerLimit: number | null = null;
  if (value.perSellerLimit !== undefined && value.perSellerLimit !== null) {
    if (!product) problem(problems, at(path, 'perSellerLimit'), 'not-allowed');
    else
      perSellerLimit = wholeNumber(
        problems,
        at(path, 'perSellerLimit'),
        value.perSellerLimit,
        1,
        PRODUCT_LIMITS.max,
      );
  }

  let fallback: ShowcaseFallback | null = null;
  if (value.fallback !== undefined && value.fallback !== null) {
    const fpath = at(path, 'fallback');
    if (!product) problem(problems, fpath, 'not-allowed');
    else if (closedObject(problems, fpath, value.fallback, ['source', 'title'])) {
      const fsource = sourceOf(problems, at(fpath, 'source'), value.fallback.source, content, true);
      const ftitle =
        value.fallback.title === null
          ? null
          : text(problems, at(fpath, 'title'), value.fallback.title, TITLE_MAX, true);
      if (fsource !== null) fallback = { source: fsource as ProductSource, title: ftitle };
    }
  }

  // A personal source is one buyer's own shelf: no shared filters, order, seller cap or fallback
  // (a fallback would show a non-personal list under a personal title), carousel or grid only.
  if (source !== null && isPersonalSource(source.kind)) {
    if (layout !== null && !(PERSONAL_LAYOUTS as readonly string[]).includes(layout)) {
      problem(problems, at(path, 'layout'), 'not-allowed');
    }
    if (order !== null && order !== 'source') problem(problems, at(path, 'order'), 'not-allowed');
    if (perSellerLimit !== null) problem(problems, at(path, 'perSellerLimit'), 'not-allowed');
    if (value.fallback !== undefined && value.fallback !== null) {
      problem(problems, at(path, 'fallback'), 'not-allowed');
    }
    if (filters !== null && JSON.stringify(filters) !== JSON.stringify(defaultFilters())) {
      problem(problems, at(path, 'filters'), 'not-allowed');
    }
  }

  // Related sources (related products design v2): "bought together" falls back to its complement
  // (same seller, with its own title), never to a substitute ("similar"); the sold-out switch
  // belongs to related rows only, and is always on for "bought together".
  let hideWhenSoldOut: boolean | undefined;
  if (source !== null && isRelatedSource(source.kind)) {
    if (source.kind === 'bought-together' && fallback?.source.kind === 'similar') {
      problem(problems, at(path, 'fallback.source.kind'), 'not-allowed');
    }
    const bought = source.kind === 'bought-together';
    hideWhenSoldOut = bool(problems, at(path, 'hideWhenSoldOut'), value.hideWhenSoldOut, bought);
    if (bought && !hideWhenSoldOut) problem(problems, at(path, 'hideWhenSoldOut'), 'always-on');
  } else if (value.hideWhenSoldOut !== undefined && value.hideWhenSoldOut !== null) {
    problem(problems, at(path, 'hideWhenSoldOut'), 'not-allowed');
  }

  // Rank numbers only for products really sold in the window (design section 7).
  if (layout === 'ranked-list' && source !== null && source.kind !== 'bestsellers') {
    problem(problems, at(path, 'layout'), 'needs-bestsellers');
  }
  const rowsAllowed = layout === 'grid' || layout === 'ranked-list';
  let rows: number | null = null;
  if (rowsAllowed) {
    rows = wholeNumber(problems, at(path, 'rows'), value.rows ?? 1, 1, MAX_ROWS);
  } else if (value.rows !== undefined && value.rows !== null)
    problem(problems, at(path, 'rows'), 'not-allowed');

  const colour = colourOf(problems, at(path, 'colour'), value.colour);
  const cardSize =
    value.cardSize === undefined
      ? 'regular'
      : oneOf(problems, at(path, 'cardSize'), value.cardSize, CARD_SIZES);
  if (!product && cardSize === 'compact') problem(problems, at(path, 'cardSize'), 'not-allowed');
  let card: Record<CardDetail, boolean> | null = null;
  if (product) card = cardOf(problems, at(path, 'card'), value.card);
  else if (value.card !== undefined && value.card !== null)
    problem(problems, at(path, 'card'), 'not-allowed');
  const devices =
    value.devices === undefined
      ? 'all'
      : oneOf(problems, at(path, 'devices'), value.devices, SHOWCASE_DEVICES);

  if (
    problems.length > 0 ||
    icon === null ||
    showAll === null ||
    source === null ||
    layout === null ||
    order === null ||
    limit === null ||
    minimum === null ||
    colour === null ||
    cardSize === null ||
    devices === null ||
    (product && (filters === null || card === null))
  ) {
    return { ok: false, problems };
  }
  const config: ShowcaseConfig = {
    title,
    subtitle,
    icon,
    showAll,
    source,
    filters,
    order,
    limit,
    minimum,
    perSellerLimit,
    fallback,
    layout,
    rows,
    colour,
    cardSize,
    card,
    devices,
    ...(hideWhenSoldOut !== undefined ? { hideWhenSoldOut } : {}),
  };
  if (Buffer.byteLength(JSON.stringify(config), 'utf8') > MAX_CONFIG_BYTES) {
    return { ok: false, problems: [{ path, code: 'too-large' }] };
  }
  return { ok: true, value: config };
}

/** Reads a stored config back; null when it no longer passes (never served unchecked). */
export function readConfig(content: ShowcaseContent, stored: unknown): ShowcaseConfig | null {
  const parsed = parseConfig(content, stored);
  return parsed.ok ? parsed.value : null;
}

function ids(problems: Problems, path: string, value: unknown, max: number): string[] | null {
  if (value === undefined || value === null) return [];
  const out = list(problems, path, value, 0, max, (itemPath, entry) =>
    uuid(problems, itemPath, entry),
  );
  if (out !== null && new Set(out).size !== out.length) {
    problem(problems, path, 'duplicate');
    return null;
  }
  return out;
}

/** The item lists of a draft, checked against its settings (design sections 5 and 8). */
export function parseItems(
  content: ShowcaseContent,
  config: ShowcaseConfig,
  value: { readonly chosen?: unknown; readonly pinned?: unknown; readonly excluded?: unknown },
): Parsed<ShowcaseItems> {
  const problems: Problems = [];
  const chosen = ids(problems, 'chosen', value.chosen, limitsOf(content).max);
  const pinned = ids(problems, 'pinned', value.pinned, MAX_PINNED);
  const excluded = ids(problems, 'excluded', value.excluded, MAX_EXCLUDED);
  if (chosen === null || pinned === null || excluded === null) return { ok: false, problems };
  const isChosen = config.source.kind === 'chosen';
  if (!isChosen && chosen.length > 0) problem(problems, 'chosen', 'not-allowed');
  if (chosen.length > config.limit) problem(problems, 'chosen', 'count');
  // Pins put products at the front; never on a ranked list, never on a hand-picked list.
  if (pinned.length > 0 && (content !== 'product' || isChosen || config.layout === 'ranked-list')) {
    problem(problems, 'pinned', 'not-allowed');
  }
  if (excluded.length > 0 && isChosen) problem(problems, 'excluded', 'not-allowed');
  // A personal source is the buyer's own: the admin neither pins nor leaves out products in it.
  if (isPersonalSource(config.source.kind)) {
    if (pinned.length > 0) problem(problems, 'pinned', 'not-allowed');
    if (excluded.length > 0) problem(problems, 'excluded', 'not-allowed');
  }
  const seen = new Set<string>(pinned);
  if (excluded.some((id) => seen.has(id))) problem(problems, 'excluded', 'duplicate');
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: { chosen, pinned, excluded } };
}

export interface DraftInput {
  readonly internalName: string | null;
  readonly config: ShowcaseConfig;
  readonly items: ShowcaseItems;
  /** Undefined: unchanged. Only a never-published showcase takes its window with the draft. */
  readonly window?: ShowcaseWindow;
  /**
   * The `updatedAt` of the version the editor loaded (its draft, else its live version). When set and
   * the version has changed since, the save is refused so two admins never overwrite each other.
   */
  readonly expectedUpdatedAt?: Temporal.Instant;
}

export interface ShowcaseWindow {
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  /**
   * The weekly recurrence (phase 5): undefined leaves the stored one as it is, null removes it.
   * With one the window needs an end date (checked against the result by the caller).
   */
  readonly recurrence?: ShowcaseRecurrence | null;
}

/** Parses an ISO instant with an offset; null when absent. */
function instantOf(
  problems: Problems,
  path: string,
  value: unknown,
  parse: (text: string) => Temporal.Instant,
): Temporal.Instant | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > 40) {
    problem(problems, path, 'type');
    return null;
  }
  try {
    return parse(value);
  } catch {
    problem(problems, path, 'format');
    return null;
  }
}

/** A window: either end may be open; when both are set the end is after the start. */
export function parseWindow(
  value: unknown,
  parse: (text: string) => Temporal.Instant,
  path = 'window',
): Parsed<ShowcaseWindow> {
  const problems: Problems = [];
  if (!closedObject(problems, path, value, ['startsAt', 'endsAt', 'recurrence'])) {
    return { ok: false, problems };
  }
  const startsAt = instantOf(problems, at(path, 'startsAt'), value.startsAt, parse);
  const endsAt = instantOf(problems, at(path, 'endsAt'), value.endsAt, parse);
  const recurrence =
    value.recurrence === undefined
      ? undefined
      : parseRecurrence(problems, at(path, 'recurrence'), value.recurrence);
  if (
    startsAt !== null &&
    endsAt !== null &&
    endsAt.epochMilliseconds <= startsAt.epochMilliseconds
  ) {
    problem(problems, at(path, 'endsAt'), 'before-start');
  }
  return problems.length > 0
    ? { ok: false, problems }
    : {
        ok: true,
        value: { startsAt, endsAt, ...(recurrence === undefined ? {} : { recurrence }) },
      };
}

/** The whole draft body of `PUT storefront/admin/showcases/:id`. */
export function parseDraft(
  content: ShowcaseContent,
  body: unknown,
  parse: (text: string) => Temporal.Instant,
): Parsed<DraftInput> {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, DRAFT_KEYS)) return { ok: false, problems };
  const internalName =
    body.internalName === undefined
      ? null
      : text(problems, 'internalName', body.internalName, INTERNAL_NAME_MAX);
  const config = parseConfig(content, body.config);
  if (!config.ok) problems.push(...config.problems);
  let window: ShowcaseWindow | undefined;
  if (body.window !== undefined) {
    const parsed = parseWindow(body.window, parse);
    if (!parsed.ok) problems.push(...parsed.problems);
    else window = parsed.value;
  }
  if (!config.ok || problems.length > 0) return { ok: false, problems: problems.slice(0, 20) };
  const expected = instantOf(problems, 'updatedAt', body.updatedAt, parse);
  if (problems.length > 0) return { ok: false, problems: problems.slice(0, 20) };
  const items = parseItems(content, config.value, body);
  if (!items.ok) return items;
  return {
    ok: true,
    value: {
      internalName,
      config: config.value,
      items: items.value,
      ...(window === undefined ? {} : { window }),
      ...(expected === null ? {} : { expectedUpdatedAt: expected }),
    },
  };
}

export interface NewShowcaseInput {
  readonly internalName: string;
  readonly content: ShowcaseContent;
}

export function parseNewShowcase(body: unknown): Parsed<NewShowcaseInput> {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, ['internalName', 'content']))
    return { ok: false, problems };
  const internalName = text(problems, 'internalName', body.internalName, INTERNAL_NAME_MAX);
  const content = oneOf(problems, 'content', body.content, SHOWCASE_CONTENTS);
  return internalName === null || content === null
    ? { ok: false, problems }
    : { ok: true, value: { internalName, content } };
}

// ---- status ---------------------------------------------------------------------------------

export function showcaseStatusOf(
  showcase: {
    readonly state: StoredShowcaseState;
    readonly startsAt: Temporal.Instant | null;
    readonly endsAt: Temporal.Instant | null;
  },
  now: Temporal.Instant,
): ShowcaseStatus {
  if (showcase.state !== 'live') return showcase.state;
  if (showcase.endsAt !== null && now.epochMilliseconds >= showcase.endsAt.epochMilliseconds)
    return 'ended';
  if (showcase.startsAt !== null && now.epochMilliseconds < showcase.startsAt.epochMilliseconds) {
    return 'scheduled';
  }
  return 'live';
}

/**
 * Whether buyers see a showcase at `now`: live in its window and, with a weekly recurrence, inside
 * one of its slots in the Market's time zone (`zone`). Without a zone a recurring showcase is not
 * shown (fail closed). The admin status stays the window's: a recurring showcase between slots is
 * still `live` there.
 */
export function showcaseShowsAt(
  showcase: {
    readonly state: StoredShowcaseState;
    readonly startsAt: Temporal.Instant | null;
    readonly endsAt: Temporal.Instant | null;
    readonly recurrence: ShowcaseRecurrence | null;
  },
  now: Temporal.Instant,
  zone: string | null,
): { readonly shows: boolean; readonly endsAt: Temporal.Instant | null } {
  if (showcaseStatusOf(showcase, now) !== 'live') return { shows: false, endsAt: null };
  if (showcase.recurrence === null) return { shows: true, endsAt: showcase.endsAt };
  if (zone === null) return { shows: false, endsAt: null };
  const slot = recurrenceSlotAt(showcase.recurrence, now, zone);
  if (!slot.active || slot.endsAt === null) return { shows: false, endsAt: null };
  // The nearer of the slot's end and the window's end: the buyer cache never outlives either.
  const endsAt =
    showcase.endsAt !== null && showcase.endsAt.epochMilliseconds < slot.endsAt.epochMilliseconds
      ? showcase.endsAt
      : slot.endsAt;
  return { shows: true, endsAt };
}

// ---- checks before a publish ----------------------------------------------------------------

/** A check of the draft: `block` stops a publish (red); `warn` does not (yellow). */
export interface ShowcaseCheck {
  readonly code: string;
  readonly severity: 'block' | 'warn';
  readonly path: string;
}

/**
 * Words a title or subtitle may not claim (design section 7): a percentage or a discount size
 * (discounts come from prices only), "cheapest" and an end time (the countdown comes from the real
 * special end). A certification is never claimed either; that check is certification's own
 * matcher over the Market's claim terms (`ShowcaseClaimTerms`), so no type is named here. The
 * site's blocked words are checked as well, as a warning (unified blocked words).
 */
const CLAIMS: readonly { readonly code: string; readonly pattern: RegExp }[] = [
  {
    code: 'title-claims-percent',
    pattern: /\d\s*(%|٪|percent\b)|(%|٪)\s*\d|\bper\s*cent\b|درصد|بالمئة/iu,
  },
  {
    code: 'title-claims-cheapest',
    pattern:
      /\b(cheapest|lowest\s+prices?|best\s+prices?|ارزان‌?ترین|الأرخص)\b|ارزان‌?ترین|الأرخص/iu,
  },
  {
    code: 'title-claims-end-time',
    pattern:
      /\b(ends?\s+(today|tonight|tomorrow|soon|in|at|on)|ending\s+soon|last\s+(chance|day)|\d+\s*(h|hrs?|hours?|mins?|minutes?|days?)\s+left|only\s+today|today\s+only|limited\s+time)\b/iu,
  },
];

export function claimChecks(config: ShowcaseConfig): ShowcaseCheck[] {
  const out: ShowcaseCheck[] = [];
  const texts: [string, string | null][] = [
    ['config.title', config.title],
    ['config.subtitle', config.subtitle],
    ['config.fallback.title', config.fallback?.title ?? null],
  ];
  for (const [path, value] of texts) {
    if (value === null) continue;
    for (const claim of CLAIMS) {
      if (claim.pattern.test(value)) out.push({ code: claim.code, severity: 'block', path });
    }
  }
  return out;
}

function luminance(hex: string): number {
  const channel = (index: number) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The WCAG contrast ratio of two `#RRGGBB` colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The text colour of a custom background: the one asked for, or black or white for `auto`. */
export function textColourOf(colour: Extract<ShowcaseColour, { preset: 'custom' }>): string {
  if (colour.text !== 'auto') return colour.text;
  return contrastRatio(colour.background, '#000000') >= contrastRatio(colour.background, '#FFFFFF')
    ? '#000000'
    : '#FFFFFF';
}

export function colourChecks(config: ShowcaseConfig): ShowcaseCheck[] {
  if (config.colour.preset !== 'custom') return [];
  const ratio = contrastRatio(config.colour.background, textColourOf(config.colour));
  return ratio + 1e-9 < MIN_TEXT_CONTRAST
    ? [{ code: 'colour-contrast-low', severity: 'block', path: 'config.colour' }]
    : [];
}

/** What a publish needs from the item lists and settings together. */
export function itemChecks(config: ShowcaseConfig, items: ShowcaseItems): ShowcaseCheck[] {
  const out: ShowcaseCheck[] = [];
  if (config.source.kind === 'chosen' && items.chosen.length < config.minimum) {
    out.push({ code: 'chosen-too-few', severity: 'block', path: 'chosen' });
  }
  // Information only: a ranked source can be short while sales are few; the fallback covers it.
  if (
    (config.source.kind === 'bestsellers' || config.source.kind === 'bestselling') &&
    config.fallback === null
  ) {
    out.push({ code: 'ranked-without-fallback', severity: 'warn', path: 'config.fallback' });
  }
  // Information only: a personal showcase shows only to a buyer who allowed personalization
  // and has viewed products; everyone else sees nothing in its place.
  if (isPersonalSource(config.source.kind)) {
    out.push({ code: 'personal-shown-with-consent', severity: 'warn', path: 'config.source' });
  }
  if (
    config.card?.timeLeft === true &&
    config.source.kind !== 'specials' &&
    config.filters?.specialsOnly !== true
  ) {
    out.push({ code: 'time-left-without-end', severity: 'warn', path: 'config.card.timeLeft' });
  }
  return out;
}

/** Every check of a draft, the blocking ones first. */
export function draftChecks(config: ShowcaseConfig, items: ShowcaseItems): ShowcaseCheck[] {
  const all = [...claimChecks(config), ...colourChecks(config), ...itemChecks(config, items)];
  return [
    ...all.filter((c) => c.severity === 'block'),
    ...all.filter((c) => c.severity === 'warn'),
  ];
}

/** The texts the site's blocked words are checked on (a warning, never a refusal). */
export const checkedTexts = (config: ShowcaseConfig): Record<string, string | null> => ({
  'config.title': config.title,
  'config.subtitle': config.subtitle,
  'config.fallback.title': config.fallback?.title ?? null,
});

/** The JSON stored for a config (a plain copy). */
export const storedConfig = (config: ShowcaseConfig): Record<string, unknown> =>
  JSON.parse(JSON.stringify(config)) as Record<string, unknown>;

/** Whether a stored value is a config object at all (repository guard). */
export const isConfigObject = (value: unknown): boolean => isRecord(value);
