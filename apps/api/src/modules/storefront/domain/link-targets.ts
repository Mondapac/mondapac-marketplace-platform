import { FOOTER_INFO_PAGES, FOOTER_SITE_PAGES } from './footer';
import { at, closedObject, code, isRecord, oneOf, problem, uuid, type Problems } from './fields';
import { externalUrl, flag, ownPath } from './link-fields';

// Where a menu entry goes: a page, a category, a product or a custom link (mega menu design v4,
// section 4), how it is checked, and whether it is live. It knows nothing of a mega menu's
// document, so another menu of the site can use the same targets and the same rule. Pure.

/** The longest outside link. */
export const TARGET_URL_MAX = 300;

/** The kinds of place an entry may go to. */
export const MENU_TARGET_KINDS = [
  'site-page',
  'info-page',
  'landing-page',
  'category',
  'product',
  'path',
  'external',
] as const;
export type MenuTargetKind = (typeof MENU_TARGET_KINDS)[number];

/** The four item types the admin chooses from (design v4 section 4). */
export const MENU_ITEM_TYPES = ['page', 'category', 'product', 'custom-link'] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

/** Which item type each stored target kind is: the one place that maps them. */
export const MENU_ITEM_TYPE_OF: Readonly<Record<MenuTargetKind, MenuItemType>> = {
  'site-page': 'page',
  'info-page': 'page',
  'landing-page': 'page',
  category: 'category',
  product: 'product',
  path: 'custom-link',
  external: 'custom-link',
};

/** The English names of the site and information pages (their page rows may have no title yet). */
const PAGE_TITLES: Readonly<Record<string, string>> = {
  home: 'Home',
  offers: 'Offers',
  sellers: 'Sellers',
  brands: 'Brands',
  blog: 'Blog',
  'saved-lists': 'Saved lists',
  'track-order': 'Track my order',
  'become-seller': 'Become a seller',
  'seller-sign-in': 'Seller sign in',
  'cookie-settings': 'Cookie settings',
  browse: 'Browse products',
  express: 'Express, same day',
  certified: 'Certified products',
  'best-sellers': 'Best sellers',
  new: 'New products',
  'gift-cards': 'Gift cards',
  recipes: 'Recipes',
  'delivery-area': 'Delivery area',
  help: 'Help centre',
  'help-delivery': 'Delivery and minimum orders',
  'help-returns': 'Returns and refunds',
  'help-contact': 'Contact us',
  'help-certificates': 'Certificate labels',
  about: 'About Mondapac',
  terms: 'Terms',
  privacy: 'Privacy',
  cookies: 'Cookie policy',
  'seller-guidelines': 'Seller guidelines',
  'seller-terms': 'Seller terms',
  'review-policy': 'Review policy',
  club: 'Buyer club',
  'sell-plans': 'Seller plans',
};

export interface MenuFixedPage {
  readonly kind: 'site-page' | 'info-page';
  readonly key: string;
  readonly title: string;
  readonly path: string;
  /** A site page's own flag; an information page is live once published (asked on every read). */
  readonly live: boolean | null;
}

/** The pages with a fixed address an entry may name: the footer's own lists, with a name. */
export const MENU_FIXED_PAGES: readonly MenuFixedPage[] = [
  ...FOOTER_SITE_PAGES.map((page) => ({
    kind: 'site-page' as const,
    key: page.key,
    title: PAGE_TITLES[page.key] ?? page.key,
    path: page.path,
    live: page.live,
  })),
  ...FOOTER_INFO_PAGES.map((page) => ({
    kind: 'info-page' as const,
    key: page.key,
    title: PAGE_TITLES[page.key] ?? page.key,
    path: page.path,
    live: null,
  })),
];

const FIXED_PAGES = new Map(MENU_FIXED_PAGES.map((page) => [`${page.kind}:${page.key}`, page]));

/** The page of a fixed address a target names, or null. */
export const fixedPageOf = (target: MenuTarget): MenuFixedPage | null =>
  target.kind === 'site-page' || target.kind === 'info-page'
    ? (FIXED_PAGES.get(`${target.kind}:${target.key}`) ?? null)
    : null;

export type MenuTarget =
  | { readonly kind: 'site-page'; readonly key: string }
  | { readonly kind: 'info-page'; readonly key: string }
  | { readonly kind: 'landing-page'; readonly id: string }
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'product'; readonly id: string }
  | { readonly kind: 'path'; readonly path: string; readonly newTab: boolean }
  | { readonly kind: 'external'; readonly url: string; readonly newTab: boolean };

const TARGET_KEYS: Readonly<Record<MenuTargetKind, readonly string[]>> = {
  'site-page': ['key'],
  'info-page': ['key'],
  'landing-page': ['id'],
  category: ['id'],
  product: ['id'],
  path: ['path', 'newTab'],
  external: ['url', 'newTab'],
};

/** Checks one target; every problem is pushed with its path. Null when there is any. */
export function parseTarget(problems: Problems, path: string, value: unknown): MenuTarget | null {
  if (!isRecord(value)) {
    problem(problems, path, value === undefined || value === null ? 'required' : 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, MENU_TARGET_KINDS);
  if (kind === null) return null;
  if (!closedObject(problems, path, value, ['kind', ...TARGET_KEYS[kind]])) return null;
  switch (kind) {
    case 'site-page':
    case 'info-page': {
      const key = code(problems, at(path, 'key'), value.key);
      if (key === null) return null;
      if (!FIXED_PAGES.has(`${kind}:${key}`)) {
        problem(problems, at(path, 'key'), 'enum');
        return null;
      }
      return { kind, key };
    }
    case 'landing-page':
    case 'category':
    case 'product': {
      const id = uuid(problems, at(path, 'id'), value.id);
      return id === null ? null : { kind, id };
    }
    case 'path': {
      const own = ownPath(problems, at(path, 'path'), value.path);
      const newTab = flag(problems, at(path, 'newTab'), value.newTab);
      return own === null || newTab === null ? null : { kind, path: own, newTab };
    }
    case 'external': {
      const url = externalUrl(problems, at(path, 'url'), value.url, TARGET_URL_MAX);
      const newTab = flag(problems, at(path, 'newTab'), value.newTab);
      return url === null || newTab === null ? null : { kind, url, newTab };
    }
  }
}

// ---- where entries go -----------------------------------------------------------------------

/** What an entry's target is now: `live`, or hidden on the site and why. */
export type MenuLinkStatus =
  | 'live'
  | 'page-not-live'
  | 'category-hidden'
  | 'product-not-live'
  /** Catalog could not answer: hidden, never guessed. */
  | 'unknown';

/** A live platform category as the menu needs it, from catalog's public tree. */
export interface MenuCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly slug: string;
  readonly name: string;
  /**
   * Catalog's own answer: "Show in menu" is on, a product with a listed Offer is on it or below
   * it, and its parent is in the menu too.
   */
  readonly inMenu: boolean;
}

/** A set of ids, or a map by id. */
type Ids = Pick<ReadonlySet<string>, 'has'>;

/** The facts of one read, asked of their owners at that moment; never stored or kept by version. */
export interface MenuLinkFacts {
  readonly publishedInfoPages: Ids;
  /** The landing pages buyers can open now (published, inside their window, not archived). */
  readonly liveLandingPages: Ids;
  /** Category id -> row; null when catalog could not answer. */
  readonly categories: ReadonlyMap<string, MenuCategory> | null;
  /** The published products among the asked ones; null when catalog could not answer. */
  readonly products: Ids | null;
}

/** The one rule for every place that asks: the editor, the preview and the buyer's read. */
export function menuLinkStatus(target: MenuTarget, facts: MenuLinkFacts): MenuLinkStatus {
  switch (target.kind) {
    case 'site-page':
      return FIXED_PAGES.get(`site-page:${target.key}`)?.live === true ? 'live' : 'page-not-live';
    case 'info-page':
      return facts.publishedInfoPages.has(target.key) ? 'live' : 'page-not-live';
    case 'landing-page':
      return facts.liveLandingPages.has(target.id) ? 'live' : 'page-not-live';
    case 'category':
      if (facts.categories === null) return 'unknown';
      return facts.categories.get(target.id)?.inMenu === true ? 'live' : 'category-hidden';
    case 'product':
      if (facts.products === null) return 'unknown';
      return facts.products.has(target.id) ? 'live' : 'product-not-live';
    case 'path':
    case 'external':
      // A custom link is checked for its form only (design section 4).
      return 'live';
  }
}
