import type {
  BrowseMenuDocument,
  BrowseMenuView,
  LeftMenuDocument,
  LeftMenuView,
  SiteMenuList,
  SiteMenuLink,
} from '../src/content/site-menus/site-menu-types.ts';
import { answerOf as megaAnswerOf, uuid } from './mega-menus-data.ts';

// The left and Browse menus as the API answers them (storefront, CMS › Menus), shared by the specs and the
// screenshots of the site menus. Test data lives here, not in src (the relay guard reads src).

export { uuid };

export const link = (id: string, over: Partial<SiteMenuLink> = {}): SiteMenuLink => ({
  id,
  label: null,
  icon: null,
  target: { kind: 'site-page', key: id },
  shown: true,
  ...over,
});

export const DEFAULTS: LeftMenuDocument = {
  items: [
    link('home', {
      icon: 'home',
      target: { kind: 'path', path: '/', newTab: false },
      label: 'Home',
    }),
    link('offers', { icon: 'tag' }),
    link('sellers', { icon: 'store' }),
    link('become-seller', { icon: 'store' }),
  ],
  showMoreAfter: null,
};

export const DOCUMENT: LeftMenuDocument = {
  items: [
    link('offers', { icon: 'tag' }),
    link('sellers', { icon: 'store', label: 'Our sellers' }),
    link('help', { target: { kind: 'info-page', key: 'help' } }),
    link('gift-cards', { icon: 'gift' }),
    link('blog', {
      target: { kind: 'external', url: 'https://blog.example.com', newTab: true },
      label: 'Blog',
    }),
  ],
  showMoreAfter: 2,
};

export const viewOf = (over: Partial<LeftMenuView> = {}): LeftMenuView => ({
  menu: 'left',
  open: true,
  status: 'changed',
  version: 4,
  hasDraftChanges: true,
  draft: {
    document: DOCUMENT,
    changedAt: '2026-12-20T01:00:00Z',
    changedBy: { displayName: 'Sam Editor' },
  },
  published: {
    version: 3,
    document: { items: DOCUMENT.items.slice(0, 3), showMoreAfter: null },
    publishedAt: '2026-12-19T01:00:00Z',
  },
  linkStatus: {
    offers: 'live',
    sellers: 'live',
    help: 'live',
    'gift-cards': 'page-not-live',
    blog: 'live',
  },
  blockedFields: [],
  versions: [
    {
      version: 3,
      publishedAt: '2026-12-19T01:00:00Z',
      publishedBy: { displayName: 'Pat Admin' },
      restoredFrom: null,
      changes: { added: 1, removed: 0, changed: 0, reordered: false, settings: false },
    },
    {
      version: 2,
      publishedAt: '2026-12-18T01:00:00Z',
      publishedBy: null,
      restoredFrom: 1,
      changes: { added: 0, removed: 1, changed: 0, reordered: true, settings: true },
    },
  ],
  defaults: DEFAULTS,
  choices: {
    limits: { leftItems: 12, shortcuts: 4, categories: 30, label: 40, documentBytes: 32768 },
  },
  ...over,
});

export const BROWSE_DEFAULTS: BrowseMenuDocument = {
  shortcuts: [
    link('offers', { icon: 'tag', label: 'Special prices' }),
    link('best-sellers', { icon: 'bolt' }),
    link('new', { icon: 'leaf' }),
    link('certified', { icon: 'store' }),
  ],
  categories: { automatic: true, items: [] },
};

/** Chosen categories: Meat and poultry (top), Lamb (below it) and Seasonal (not in the menu). */
export const BROWSE: BrowseMenuDocument = {
  shortcuts: [
    link('offers', { icon: 'tag', label: 'Special prices' }),
    link('gift-cards', { icon: 'gift' }),
  ],
  categories: {
    automatic: false,
    items: [
      { id: 'meat', categoryId: uuid(1), label: null, shown: true },
      { id: 'lamb', categoryId: uuid(6), label: 'Lamb cuts', shown: true },
      { id: 'seasonal', categoryId: uuid(11), label: null, shown: true },
    ],
  },
};

export const browseViewOf = (over: Partial<BrowseMenuView> = {}): BrowseMenuView => ({
  menu: 'browse',
  open: true,
  status: 'changed',
  version: 7,
  hasDraftChanges: true,
  draft: {
    document: BROWSE,
    changedAt: '2026-12-20T01:00:00Z',
    changedBy: { displayName: 'Sam Editor' },
  },
  published: {
    version: 6,
    document: { ...BROWSE_DEFAULTS, shortcuts: BROWSE.shortcuts.slice(0, 1) },
    publishedAt: '2026-12-19T01:00:00Z',
  },
  linkStatus: {
    offers: 'live',
    'gift-cards': 'page-not-live',
    meat: 'live',
    lamb: 'live',
    seasonal: 'category-hidden',
  },
  blockedFields: [],
  versions: [
    {
      version: 6,
      publishedAt: '2026-12-19T01:00:00Z',
      publishedBy: { displayName: 'Pat Admin' },
      restoredFrom: null,
      changes: { added: 0, removed: 3, changed: 0, reordered: false, settings: true },
    },
  ],
  defaults: BROWSE_DEFAULTS,
  choices: {
    limits: { leftItems: 12, shortcuts: 8, categories: 30, label: 40, documentBytes: 32768 },
  },
  ...over,
});

export const LIST: SiteMenuList = {
  items: [
    {
      menu: 'left',
      status: 'changed',
      version: 4,
      counts: { links: 5, categories: null },
      updatedAt: '2026-12-20T01:00:00Z',
      updatedBy: { displayName: 'Sam Editor' },
      open: true,
    },
    {
      menu: 'browse',
      status: 'default',
      version: 0,
      counts: { links: 0, categories: null },
      updatedAt: null,
      updatedBy: null,
      open: true,
    },
  ],
};

/** What the API answers to the editor's reads: the site menus' page list is the mega menus' one. */
export const answerOf = (path: string): unknown =>
  megaAnswerOf(
    path.replace('storefront/admin/site-menus/link-pages?', 'storefront/admin/link-pages?'),
  );
