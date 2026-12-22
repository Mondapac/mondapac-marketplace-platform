import { SHOWCASE_ICON_KEYS } from '@mondapac/ui/showcase-icons';
import type { ShowcaseRecurrence } from './showcase-recurrence.ts';
// The showcases as the admin panel reads them (apps/api storefront module:
// admin-showcase.controller.ts, showcase.dto.ts and domain/showcases.ts). The permission keys,
// paths and closed lists of the screens live here, once.

export const SHOWCASE_READ_PERMISSION = 'storefront.showcase.read';
export const SHOWCASE_EDIT_PERMISSION = 'storefront.showcase.edit';
export const SHOWCASE_PAUSE_PERMISSION = 'storefront.showcase.pause';
export const SHOWCASE_PUBLISH_PERMISSION = 'storefront.showcase.publish';

export const SHOWCASES_API_PATH = 'storefront/admin/showcases';
export const SHOWCASES_PATH = '/content/showcases';
/** The saved-filter key of the list in the shared registry. */
export const SHOWCASES_SAVED_KEY = 'admin.storefront.showcases';
/**
 * The showcase page (edit, preview, add to page) exists since phase 2 PR 2; the list shows the New
 * showcase button and links to it. The flag stays so the list's tests can switch it off.
 */
export const SHOWCASE_PAGE_READY = true;
export const showcasePath = (showcaseId: string): string => `${SHOWCASES_PATH}/${showcaseId}`;

/** The commands of a showcase, each a POST on `storefront/admin/showcases/:id/<command>`. */
export type ShowcaseCommand = 'publish' | 'pause' | 'resume' | 'archive' | 'duplicate';
export const commandPath = (showcaseId: string, command: ShowcaseCommand): string =>
  `${SHOWCASES_API_PATH}/${showcaseId}/${command}`;
export const windowPath = (showcaseId: string): string =>
  `${SHOWCASES_API_PATH}/${showcaseId}/window`;
export const PREVIEW_API_PATH = 'search/admin/showcase-preview';
export const detailPath = (showcaseId: string): string => `${SHOWCASES_API_PATH}/${showcaseId}`;

export const SHOWCASE_CONTENTS = ['product', 'brand', 'category'] as const;
export type ShowcaseContent = (typeof SHOWCASE_CONTENTS)[number];
/** What a new showcase can show: products, brands and categories. */
export const CREATABLE_CONTENTS: readonly ShowcaseContent[] = SHOWCASE_CONTENTS;
export const SHOWCASE_LAYOUTS = [
  'carousel',
  'grid',
  'ranked-list',
  'deal-band',
  'tile-row',
] as const;
export type ShowcaseLayout = (typeof SHOWCASE_LAYOUTS)[number];
export const USED_FILTERS = ['used', 'unused'] as const;

/** The status an admin sees (the API derives scheduled and ended from the window and the clock). */
export const SHOWCASE_STATUSES = [
  'draft',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
] as const;
export type ShowcaseStatus = (typeof SHOWCASE_STATUSES)[number];
export const isKnownStatus = (value: string): value is ShowcaseStatus =>
  (SHOWCASE_STATUSES as readonly string[]).includes(value);
export const isKnownContent = (value: string): value is ShowcaseContent =>
  (SHOWCASE_CONTENTS as readonly string[]).includes(value);
export const isKnownLayout = (value: string): value is ShowcaseLayout =>
  (SHOWCASE_LAYOUTS as readonly string[]).includes(value);

export const NAME_MAX = 80;

/** A row of `GET storefront/admin/showcases`. */
export interface ShowcaseSummary {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly hasDraft: boolean;
  readonly updatedAt: string;
  readonly layout: ShowcaseLayout | null;
  readonly sourceKind: string | null;
  /** Pages whose published version shows it, and pages whose draft holds it. */
  readonly publishedPages: number;
  readonly draftPages: number;
}

export interface ShowcaseCheck {
  readonly code: string;
  readonly severity: 'block' | 'warn';
  readonly path: string;
}

export interface ShowcaseVersion {
  readonly id: string;
  readonly versionNo: number;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

export const RANK_WINDOWS = ['24h', '7d', '30d'] as const;
export type RankWindow = (typeof RANK_WINDOWS)[number];
/** "none" plus the catalogue the storefront draws (packages/ui showcase-icons). */
export const SHOWCASE_ICONS = ['none', ...SHOWCASE_ICON_KEYS] as const;
export const SHOWCASE_ORDERS = ['source', 'ending-soonest', 'cheapest', 'newest'] as const;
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
export const TITLE_MAX = 80;
export const SUBTITLE_MAX = 120;
export const MAX_PINNED = 6;
export const MAX_EXCLUDED = 200;
export const PRODUCT_LIMITS = { min: 4, max: 24 } as const;
export const CATEGORY_LIMITS = { min: 4, max: 16 } as const;
export const MAX_ROWS = 3;

/** The sources the form offers for brand and category content (the API's BRAND_ and CATEGORY_SOURCES). */
export const FORM_BRAND_SOURCES = ['chosen', 'bestselling'] as const;
export const FORM_CATEGORY_SOURCES = ['chosen', 'subcategories', 'bestselling'] as const;

/** The sources the form offers for product content (the API also knows `seller` and `page-context`). */
export const FORM_PRODUCT_SOURCES = [
  'specials',
  'bestsellers',
  'new-arrivals',
  'top-rated',
  'category',
  'brand',
  'chosen',
  // Personal sources (phase 5): filled for each buyer who agreed to personalization.
  'for-you',
  'recently-viewed',
] as const;

/** The personal sources: carousel or grid only, no filters, order, fallback, pins or exclusions. */
export const PERSONAL_SOURCES: readonly string[] = ['for-you', 'recently-viewed'];
export const PERSONAL_LAYOUTS: readonly string[] = ['carousel', 'grid'];
export const isPersonalSource = (kind: string): boolean => PERSONAL_SOURCES.includes(kind);

/**
 * The sources related to the product page's own product (the API's RELATED_SHOWCASE_SOURCES). They
 * fit only a showcase placed on the product page; the API refuses them elsewhere.
 */
export const FORM_RELATED_SOURCES = [
  'similar',
  'same-brand',
  'same-seller',
  'bought-together',
  'picked',
] as const;
export const isRelatedSource = (kind: string): boolean =>
  (FORM_RELATED_SOURCES as readonly string[]).includes(kind);

/** The slot of the product page placed right after the product's details (one showcase). */
export const AFTER_DETAILS_SLOT = 'after-details';

/**
 * The settings of a version as the API sends them (domain/showcases.ts ShowcaseConfig). The parts
 * the form does not edit (filters, fallback, a seller or page-context source) go back unchanged.
 */
export interface ShowcaseConfig {
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly icon: (typeof SHOWCASE_ICONS)[number];
  readonly showAll:
    | { readonly kind: 'auto' }
    | { readonly kind: 'off' }
    | { readonly kind: 'path'; readonly path: string };
  readonly source: {
    readonly kind: string;
    readonly window?: RankWindow;
    readonly categoryId?: string;
    readonly includeSubcategories?: boolean;
    readonly brandId?: string;
    readonly sellerId?: string;
  };
  readonly filters: object | null;
  readonly order: (typeof SHOWCASE_ORDERS)[number];
  readonly limit: number;
  readonly minimum: number;
  readonly perSellerLimit: number | null;
  readonly fallback: object | null;
  readonly layout: ShowcaseLayout;
  readonly rows: number | null;
  readonly colour:
    | { readonly preset: (typeof COLOUR_PRESETS)[number] }
    | { readonly preset: 'custom'; readonly background: string; readonly text: string };
  readonly cardSize: (typeof CARD_SIZES)[number];
  readonly card: Readonly<Record<CardDetail, boolean>> | null;
  readonly devices: (typeof SHOWCASE_DEVICES)[number];
  /** Related sources only: hide the row while no seller has the open product in stock. */
  readonly hideWhenSoldOut?: boolean;
}

export interface ShowcaseItems {
  readonly chosen: readonly string[];
  readonly pinned: readonly string[];
  readonly excluded: readonly string[];
}

export interface ShowcaseVersionFull extends ShowcaseVersion {
  /** Null when the stored settings no longer pass the schema. */
  readonly config: ShowcaseConfig | null;
  readonly items: ShowcaseItems;
}

export interface ShowcaseUse {
  readonly pageId: string;
  readonly path: string;
  readonly title: string;
  readonly slot: string;
  readonly position: number;
  readonly state: 'draft' | 'published';
  readonly enabled: boolean;
}

/** `GET storefront/admin/showcases/:id` and the answer of create and every command (the parts used here). */
export interface ShowcaseDetail {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  readonly hasDraft: boolean;
  readonly startsAt?: string | null;
  readonly endsAt?: string | null;
  /** The weekly recurrence on the Market's clock (phase 5); null or absent: none. */
  readonly recurrence?: ShowcaseRecurrence | null;
  readonly updatedAt?: string;
  readonly draft: ShowcaseVersionFull | null;
  readonly live: ShowcaseVersionFull | null;
  readonly checks: readonly ShowcaseCheck[];
  readonly blockedFields?: readonly string[];
  readonly usedOn: readonly ShowcaseUse[];
  readonly versions?: readonly ShowcaseVersion[];
}

/** What the signed-in admin may do with showcases; each control is absent without its key. */
/** The translation store's key: the showcase's Translations window needs it. */
export const SHOWCASE_TRANSLATE_PERMISSION = 'languages.translation.edit';

export interface ShowcaseGates {
  readonly edit: boolean;
  readonly pause: boolean;
  readonly publish: boolean;
}

export const gatesOf = (permissionKeys: readonly string[]): ShowcaseGates => ({
  edit: permissionKeys.includes(SHOWCASE_EDIT_PERMISSION),
  pause: permissionKeys.includes(SHOWCASE_PAUSE_PERMISSION),
  publish: permissionKeys.includes(SHOWCASE_PUBLISH_PERMISSION),
});

/** A showcase that buyers can see now or will see when its window opens. */
export const isServed = (status: ShowcaseStatus): boolean =>
  status === 'live' || status === 'scheduled';
export const MAX_SHOWCASES_PER_PAGE = 8;

/**
 * The body that puts a showcase on a page: the module and the showcase's id, nothing else. A
 * `categoryIds` list narrows a showcase on a category page and must hold one to sixteen ids, so an
 * empty list is refused; leaving it out means every category page.
 */
export const showcaseModuleBody = (showcaseId: string) =>
  ({ module: 'showcase', config: { showcaseId } }) as const;

/** The page slots that take category showcases only (the API's CATEGORY_ONLY_SLOTS). */
export const CATEGORY_ONLY_SLOTS: readonly string[] = ['categories'];
