import type { ModuleConfig, ModuleKey } from './modules';

// Page templates, their slots and the system pages of the buyer site (content-management analysis
// 2, 3-a and 4; john 17 Oct). All of it is code, never rows: an admin can only fill the `modules`
// slots of a template with the modules it allows, between its minimum and maximum. A `fixed`
// slot is a section the buyer app draws itself (product details, the product list of a category,
// the cart) and takes no module. The header, the left rail's "Browse products" button, the
// mobile bottom bar and the footer are no slot of any template: they are locked in the app. The
// navigation (the left-rail items and the Browse drawer's category lists) is the system page
// `navigation`, edited as a draft and live only after a platform admin approves it.

/** The template of the information pages: their published words are translated (PR 3). */
export const INFO_TEMPLATE_KEY = 'system.info';

/** The template of the store's plan pages (membership plan v5.2 section 13). */
export const MEMBERSHIP_TEMPLATE_KEY = 'system.membership';

/** The modules that show a program of the plan builder. */
export const PLAN_MODULES = [
  'plan-cards',
  'plan-comparison',
  'my-membership',
  'plan-calculator',
] as const satisfies readonly ModuleKey[];

export type SlotKind = 'modules' | 'fixed';
export type SlotWidth = 'full' | 'column';
export type LinkedType = 'category' | 'product' | 'seller';
export const LINKED_TYPES: readonly LinkedType[] = ['category', 'product', 'seller'];

export interface SlotDefinition {
  readonly key: string;
  readonly kind: SlotKind;
  readonly modules: readonly ModuleKey[];
  readonly min: number;
  readonly max: number;
  readonly width: SlotWidth;
}

export interface DefaultPlacement {
  readonly module: ModuleKey;
  readonly config: ModuleConfig;
}

export interface TemplateDefinition {
  readonly key: string;
  /** `dynamic`: offered when an admin creates a page; `system`: the template of one system page. */
  readonly scope: 'dynamic' | 'system';
  readonly slots: readonly SlotDefinition[];
  /** The entity types a page of this template may be linked to. */
  readonly linkable: readonly LinkedType[];
  /**
   * Sections and columns (page editor design v5, section 4): absent = up to four columns;
   * `single` = one-column sections only (product, cart, search: buying comes first);
   * `none` = no layout at all (navigation, locked pages).
   */
  readonly layout?: 'single' | 'none';
  /**
   * The modules a new draft starts with, per slot. Defaults hold no invented copy: only modules
   * whose texts are optional, or texts taken from the page's own title.
   */
  readonly defaults: (page: {
    readonly title: string;
  }) => Readonly<Record<string, readonly DefaultPlacement[]>>;
}

/** Most modules any slot may hold, whatever its own maximum, so a page stays fast (analysis 8). */
export const MAX_MODULES_PER_SLOT = 30;

const slot = (
  key: string,
  modules: readonly ModuleKey[],
  min: number,
  max: number,
  width: SlotWidth = 'full',
): SlotDefinition => ({ key, kind: 'modules', modules, min, max, width });
const fixed = (key: string): SlotDefinition => ({
  key,
  kind: 'fixed',
  modules: [],
  min: 0,
  max: 0,
  width: 'full',
});

const shelf = (kind: 'bestsellers' | 'specials' | 'linked'): DefaultPlacement => ({
  module: 'product-shelf',
  config: { source: { kind }, limit: 12 },
});

const TEMPLATE_LIST: readonly TemplateDefinition[] = [
  // Dynamic templates, offered at page creation (analysis 3-a).
  {
    key: 'campaign-landing',
    scope: 'dynamic',
    linkable: ['category', 'seller', 'product'],
    slots: [
      slot('hero', ['banner', 'slider'], 1, 1),
      slot('benefits', ['info-strip'], 0, 1),
      slot(
        'main',
        [
          'product-shelf',
          'showcase',
          'banner',
          'slider',
          'tiles',
          'image-text',
          'text-block',
          // A new program gets a page of its own without code (membership plan section 13).
          ...PLAN_MODULES,
        ],
        1,
        8,
      ),
      slot('bottom', ['faq', 'text-block'], 0, 2, 'column'),
    ],
    defaults: ({ title }) => ({
      hero: [
        { module: 'banner', config: { title, image: { ref: 'campaign-default', alt: title } } },
      ],
      benefits: [
        { module: 'info-strip', config: { items: [{ icon: 'delivery' }, { icon: 'tax' }] } },
      ],
      main: [shelf('specials'), shelf('bestsellers')],
    }),
  },
  {
    key: 'brand-page',
    scope: 'dynamic',
    linkable: ['seller', 'category'],
    slots: [
      slot('header', ['brand-header'], 1, 1),
      slot('main', ['product-shelf', 'showcase', 'banner', 'slider', 'tiles', 'image-text'], 1, 8),
      slot('about', ['image-text', 'text-block'], 0, 3, 'column'),
    ],
    defaults: ({ title }) => ({
      header: [{ module: 'brand-header', config: { name: title } }],
      main: [shelf('linked')],
    }),
  },
  {
    key: 'product-spotlight',
    scope: 'dynamic',
    linkable: ['product'],
    slots: [
      slot('hero', ['product-spotlight'], 1, 1),
      slot('details', ['text-block', 'image-text', 'info-strip'], 0, 4, 'column'),
      slot('related', ['product-shelf', 'showcase'], 0, 2),
      slot('faq', ['faq'], 0, 1, 'column'),
    ],
    defaults: () => ({
      hero: [{ module: 'product-spotlight', config: {} }],
      related: [shelf('linked')],
    }),
  },
  {
    key: 'info-page',
    scope: 'dynamic',
    linkable: [],
    slots: [
      slot('body', ['text-block', 'image-text'], 1, 10, 'column'),
      slot('faq', ['faq'], 0, 1, 'column'),
    ],
    defaults: () => ({}),
  },
  // System page templates (analysis 2).
  {
    key: 'system.home',
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner', 'slider'], 0, 5),
      // A category showcase may take the category strip's place (design v5, john 22 Dec 2026).
      slot('categories', ['category-circles', 'showcase'], 0, 1),
      slot(
        'main',
        [
          'product-shelf',
          'showcase',
          'banner',
          'slider',
          'tiles',
          'sellers-near-you',
          'image-text',
        ],
        1,
        12,
      ),
      slot('end', ['info-strip', 'text-block', 'image-text'], 0, 3),
    ],
    defaults: () => ({
      categories: [{ module: 'category-circles', config: {} }],
      main: [
        shelf('bestsellers'),
        shelf('specials'),
        { module: 'sellers-near-you', config: { limit: 8 } },
      ],
      end: [{ module: 'info-strip', config: { items: [{ icon: 'delivery' }, { icon: 'tax' }] } }],
    }),
  },
  {
    key: 'system.offers',
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner', 'slider', 'showcase'], 0, 3),
      slot('main', ['product-shelf', 'showcase', 'banner', 'slider', 'tiles'], 1, 12),
    ],
    defaults: () => ({ main: [shelf('specials')] }),
  },
  {
    key: 'system.express',
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner', 'slider'], 0, 3),
      slot('main', ['product-shelf', 'showcase', 'banner', 'slider'], 1, 12),
    ],
    defaults: () => ({ main: [shelf('bestsellers')] }),
  },
  {
    key: 'system.category',
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner', 'slider', 'text-block', 'showcase'], 0, 2),
      fixed('listing'),
      slot('bottom', ['product-shelf', 'showcase', 'slider', 'text-block', 'faq'], 0, 3),
    ],
    defaults: () => ({}),
  },
  {
    key: 'system.search',
    layout: 'single',
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner'], 0, 1),
      fixed('results'),
      slot('no-results', ['product-shelf', 'showcase', 'slider', 'text-block'], 0, 2),
    ],
    defaults: () => ({ 'no-results': [shelf('bestsellers')] }),
  },
  {
    key: 'system.product',
    layout: 'single',
    scope: 'system',
    linkable: [],
    // `after-details` (related products design v2, john's Q1, 22 Dec 2026): one showcase after
    // the details and other sellers, before the reviews, drawn in the page's own server render.
    // `below` stays after the reviews.
    slots: [
      fixed('details'),
      slot('after-details', ['showcase'], 0, 1),
      slot('below', ['product-shelf', 'showcase', 'banner', 'slider'], 0, 3),
    ],
    defaults: () => ({}),
  },
  {
    key: 'system.sellers',
    scope: 'system',
    linkable: [],
    slots: [slot('top', ['banner', 'slider', 'text-block'], 0, 2), fixed('list')],
    defaults: () => ({}),
  },
  {
    key: 'system.seller',
    scope: 'system',
    linkable: [],
    slots: [
      fixed('header'),
      slot('below-header', ['banner', 'slider', 'text-block', 'showcase'], 0, 2),
      fixed('products'),
    ],
    defaults: () => ({}),
  },
  {
    key: 'system.cart',
    layout: 'single',
    scope: 'system',
    linkable: [],
    // Only one promotion slot under the cart; the minimum-order message and GST stay locked.
    slots: [
      fixed('cart'),
      slot('below-cart', ['product-shelf', 'showcase', 'banner', 'slider'], 0, 1),
    ],
    defaults: () => ({}),
  },
  {
    // The footer's information pages (help, about, legal): admin-written text, drawn by the buyer
    // app at a fixed route. Never published, the route shows "coming soon".
    key: INFO_TEMPLATE_KEY,
    scope: 'system',
    linkable: [],
    slots: [
      slot('body', ['text-block', 'image-text'], 1, 10, 'column'),
      slot('faq', ['faq'], 0, 1, 'column'),
    ],
    defaults: () => ({}),
  },
  {
    // The store's two plan pages, for buyers and for sellers. Buyers get "not found" until the page
    // is published and a program it shows is on, so the defaults are only a start for the admin.
    key: MEMBERSHIP_TEMPLATE_KEY,
    scope: 'system',
    linkable: [],
    slots: [
      slot('top', ['banner', 'slider'], 0, 2),
      slot(
        'main',
        [...PLAN_MODULES, 'banner', 'tiles', 'image-text', 'text-block', 'info-strip', 'faq'],
        1,
        12,
      ),
    ],
    defaults: () => ({
      main: [
        { module: 'plan-cards', config: {} },
        { module: 'plan-comparison', config: {} },
        { module: 'plan-calculator', config: {} },
      ],
    }),
  },
  {
    key: 'system.locked',
    layout: 'none',
    scope: 'system',
    linkable: [],
    slots: [fixed('content')],
    defaults: () => ({}),
  },
  {
    key: 'system.navigation',
    layout: 'none',
    scope: 'system',
    linkable: [],
    slots: [
      slot('rail', ['nav-link'], 0, 12, 'column'),
      // `drawer-popular` of older versions is no longer read: Settings › Site search holds that list.
      slot('drawer-categories', ['nav-category'], 0, 30, 'column'),
    ],
    defaults: () => ({}),
  },
];

export const TEMPLATES: ReadonlyMap<string, TemplateDefinition> = new Map(
  TEMPLATE_LIST.map((template) => [template.key, template]),
);

export const DYNAMIC_TEMPLATE_KEYS: readonly string[] = TEMPLATE_LIST.filter(
  (template) => template.scope === 'dynamic',
).map((template) => template.key);

/** How much of a system page an admin may change (analysis 2). */
export type EditLevel = 'full' | 'limited' | 'locked' | 'navigation';

export interface SystemPageDefinition {
  readonly key: string;
  readonly templateKey: string;
  readonly editLevel: EditLevel;
  /** The page's path in the buyer site; a `:name` part is filled by the app. */
  readonly path: string;
  /**
   * A legal page (terms, privacy, cookie policy, seller terms; john's Q5, 7 Dec 2026): a second person publishes
   * it, never an admin who changed its draft.
   */
  readonly legal: boolean;
}

const system = (
  key: string,
  templateKey: string,
  editLevel: EditLevel,
  path: string,
  legal = false,
): SystemPageDefinition => ({ key, templateKey, editLevel, path, legal });

export const SYSTEM_PAGE_LIST: readonly SystemPageDefinition[] = [
  system('home', 'system.home', 'full', '/'),
  system('offers', 'system.offers', 'full', '/offers'),
  system('express', 'system.express', 'full', '/express'),
  system('category', 'system.category', 'limited', '/c/:category'),
  system('search', 'system.search', 'limited', '/search'),
  system('product', 'system.product', 'limited', '/p/:product'),
  system('sellers', 'system.sellers', 'limited', '/sellers'),
  system('seller', 'system.seller', 'limited', '/s/:seller'),
  system('cart', 'system.cart', 'limited', '/cart'),
  system('checkout', 'system.locked', 'locked', '/checkout'),
  system('order-confirmation', 'system.locked', 'locked', '/orders/:order'),
  system('account', 'system.locked', 'locked', '/account'),
  system('navigation', 'system.navigation', 'navigation', '/'),
  // The footer's information pages (footer pages design v3, phase 0).
  system('help', 'system.info', 'full', '/help'),
  system('help-delivery', 'system.info', 'full', '/help/delivery'),
  system('help-returns', 'system.info', 'full', '/help/returns'),
  system('help-contact', 'system.info', 'full', '/help/contact'),
  system('help-certificates', 'system.info', 'full', '/help/certificates'),
  system('about', 'system.info', 'full', '/about'),
  system('terms', 'system.info', 'full', '/terms', true),
  system('privacy', 'system.info', 'full', '/privacy', true),
  // What the shop stores in a browser. `/cookies` stays the page where a buyer makes the choice.
  // The key is the one a language's publish gate asks for (`legal.cookies.*`).
  system('cookies', 'system.info', 'full', '/cookie-policy', true),
  system('seller-guidelines', 'system.info', 'full', '/sell/guidelines'),
  system('seller-terms', 'system.info', 'full', '/sell/terms', true),
  // How buyer reviews work (reviews v2, owner approval 7 Dec 2026); not a legal page.
  system('review-policy', 'system.info', 'full', '/review-policy'),
  system('club', MEMBERSHIP_TEMPLATE_KEY, 'full', '/club'),
  system('sell-plans', MEMBERSHIP_TEMPLATE_KEY, 'full', '/sell/plans'),
];

export const SYSTEM_PAGES: ReadonlyMap<string, SystemPageDefinition> = new Map(
  SYSTEM_PAGE_LIST.map((page) => [page.key, page]),
);

/** Whether a page is a legal system page, which a second person must publish. */
export const isLegalPage = (page: { readonly systemKey: string | null }): boolean =>
  page.systemKey !== null && SYSTEM_PAGES.get(page.systemKey)?.legal === true;

/** The system page that holds the navigation; edited and approved through its own use cases. */
export const NAVIGATION_KEY = 'navigation';

/**
 * Slugs a dynamic page may not take, so `/l/<slug>` never reads like a system word, and words
 * the buyer app may want for its own routes later.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  ...SYSTEM_PAGE_LIST.map((page) => page.key),
  'admin',
  'api',
  'c',
  'p',
  's',
  'l',
  'login',
  'sign-in',
  'sign-up',
  'orders',
  'plans',
  'membership',
  'new',
  'preview',
  'draft',
]);

export const templateOf = (key: string): TemplateDefinition => {
  const template = TEMPLATES.get(key);
  // Only code writes template keys; an unknown one means damage, never guessed.
  if (template === undefined) throw new Error('storefront.template-unknown');
  return template;
};
