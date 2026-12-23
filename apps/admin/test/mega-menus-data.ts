import type {
  LinkStatus,
  MenuBarItem,
  MenuDocument,
  MenuLimits,
  MenuList,
  MenuView,
} from '../src/content/mega-menus/menu-types.ts';

// Sample menus for the specs and the screenshots (test/mega-menus-shots).

export const uuid = (n: number): string =>
  `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

export const LIMITS: MenuLimits = {
  menus: 30,
  name: 80,
  versions: 500,
  items: 10,
  itemLabel: 24,
  columns: 5,
  columnsWithBanner: 4,
  columnTitle: 40,
  linksPerColumn: 10,
  linkLabel: 40,
  minTiles: 3,
  tiles: 12,
  listLinks: 10,
  links: 150,
  bannerTitle: 40,
  bannerText: 100,
  bannerLinkLabel: 24,
  imageAlt: 160,
  externalUrl: 300,
};

const category = (n: number, parent: number | null, name: string, inMenu = true) => ({
  id: uuid(n),
  parentId: parent === null ? null : uuid(parent),
  name,
  inMenu,
});
/** `GET catalog/categories`, depth first. */
export const CATEGORIES = [
  category(1, null, 'Meat and poultry'),
  category(2, 1, 'Beef and veal'),
  category(3, 2, 'Steaks'),
  category(4, 2, 'Roasts'),
  category(5, 2, 'Mince and burgers'),
  category(6, 1, 'Lamb'),
  category(7, 6, 'Chops and cutlets'),
  category(8, 6, 'Leg and shoulder'),
  category(9, null, 'Bakery'),
  category(10, null, 'Pantry'),
  category(11, 10, 'Seasonal', false),
];

/** `GET storefront/admin/link-pages`. */
export const PAGES = [
  { kind: 'site-page', key: 'offers', title: 'Offers', path: '/offers', live: true },
  { kind: 'site-page', key: 'sellers', title: 'Sellers', path: '/sellers', live: true },
  { kind: 'site-page', key: 'gift-cards', title: 'Gift cards', path: '/gift-cards', live: false },
  { kind: 'info-page', key: 'help', title: 'Help', path: '/help', live: true },
  {
    kind: 'landing-page',
    key: uuid(50),
    title: 'Weekend barbecue',
    path: '/l/weekend-barbecue',
    live: true,
  },
].map((page) => ({ ref: `${page.kind}:${page.key}`, ...page }));

/** `GET catalog/admin/products`. */
export const PRODUCTS = [
  ['Lamb shoulder, bone in', 'published', 2],
  ['Lamb leg steaks', 'published', 1],
  ['Atlantic salmon fillet', 'published', 0],
  ['Aged cheddar, 500 g', 'archived', 1],
].map(([name, status, offerCount], index) => ({
  productId: uuid(100 + index),
  productCode: `P-${1024 + index}`,
  name,
  primaryImageId: null,
  status,
  offerCount,
}));

const barbecue = { kind: 'landing-page', id: uuid(50) } as const;
export const PICTURE = uuid(200);

export const itemOf = (id: string, over: Partial<MenuBarItem> = {}): MenuBarItem => ({
  id,
  label: null,
  shown: true,
  target: { kind: 'site-page', key: 'offers' },
  panel: null,
  ...over,
});

export const DOCUMENT: MenuDocument = {
  items: [
    itemOf('barbecue', {
      target: barbecue,
      panel: {
        kind: 'columns-banner',
        columns: [
          { id: 'beef', kind: 'category', title: 'For the grill', categoryId: uuid(2), limit: 6 },
          { id: 'lamb', kind: 'category', title: null, categoryId: uuid(6), limit: 6 },
          {
            id: 'plan',
            kind: 'links',
            title: 'Plan it',
            links: [
              { id: 'guide', label: 'Barbecue guide', target: barbecue },
              { id: 'cards', label: null, target: { kind: 'site-page', key: 'gift-cards' } },
              { id: 'shoulder', label: null, target: { kind: 'product', id: uuid(100) } },
            ],
          },
        ],
        banner: {
          id: 'banner',
          image: { ref: PICTURE, alt: 'A tray of marinated skewers' },
          title: 'Weekend barbecue',
          text: 'Marinated meats and skewers',
          linkLabel: 'Shop now',
          target: barbecue,
        },
      },
    }),
    itemOf('gifts', {
      label: 'Gift ideas',
      target: null,
      panel: {
        kind: 'tiles',
        tiles: [
          { id: 'tile-lamb', label: null, target: { kind: 'category', id: uuid(6) }, image: null },
          {
            id: 'tile-steaks',
            label: null,
            target: { kind: 'product', id: uuid(101) },
            image: { ref: PICTURE, alt: 'Lamb leg steaks on a board' },
          },
          {
            id: 'tile-bakery',
            label: null,
            target: { kind: 'category', id: uuid(9) },
            image: null,
          },
        ],
      },
    }),
    itemOf('offers'),
    itemOf('help', {
      target: { kind: 'info-page', key: 'help' },
      panel: {
        kind: 'list',
        links: [
          { id: 'sellers', label: null, target: { kind: 'site-page', key: 'sellers' } },
          {
            id: 'recipes',
            label: 'Recipe ideas',
            target: { kind: 'external', url: 'https://example.com/recipes', newTab: true },
          },
        ],
      },
    }),
    itemOf('cards-item', { target: { kind: 'site-page', key: 'gift-cards' } }),
  ],
};

export const STATUS: Readonly<Record<string, LinkStatus>> = {
  barbecue: 'live',
  cards: 'page-not-live',
};

export const viewOf = (over: Partial<MenuView> = {}): MenuView => ({
  id: uuid(300),
  name: 'Main menu',
  status: 'changed',
  version: 7,
  hasDraftChanges: true,
  draft: {
    document: DOCUMENT,
    changedAt: '2026-12-23T01:00:00Z',
    changedBy: { displayName: 'John' },
  },
  published: { version: 5, document: DOCUMENT, publishedAt: '2026-12-22T01:00:00Z' },
  linkStatus: STATUS,
  missing: [],
  blockedFields: [],
  versions: [
    {
      version: 5,
      publishedAt: '2026-12-22T01:00:00Z',
      publishedBy: { displayName: 'John' },
      restoredFrom: null,
      changes: { added: 1, removed: 0, changed: 2, reordered: true },
    },
    {
      version: 2,
      publishedAt: '2026-12-20T01:00:00Z',
      publishedBy: null,
      restoredFrom: 1,
      changes: { added: 0, removed: 0, changed: 0, reordered: false },
    },
  ],
  choices: { limits: LIMITS },
  ...over,
});

export const LIST: MenuList = {
  items: [
    ['Main menu', 'changed', 8],
    ['Meat specialists', 'published', 6],
    ['Ramadan 2027', 'draft', 7],
  ].map(([name, status, itemCount], index) => ({
    id: uuid(300 + index),
    name: name as string,
    status: status as 'draft',
    version: 7 - index,
    publishedVersion: status === 'draft' ? null : 5,
    itemCount: itemCount as number,
    updatedAt: '2026-12-23T01:00:00Z',
    updatedBy: index === 2 ? null : { displayName: 'John' },
  })),
  limits: { menus: 30 },
};

/** What the API answers to the reads of the editor, by path; null for any other path. */
export function answerOf(path: string): unknown {
  const query = new URLSearchParams(path.split('?')[1] ?? '');
  const ids = query.get('ids')?.split(',');
  const q = (query.get('q') ?? '').toLowerCase();
  const page = <T>(rows: readonly T[], idOf: (row: T) => string, nameOf: (row: T) => unknown) => {
    const items = rows.filter((row) =>
      ids === undefined ? String(nameOf(row)).toLowerCase().includes(q) : ids.includes(idOf(row)),
    );
    return { items, total: items.length, hasNext: false };
  };
  if (path === 'catalog/categories') return { categories: CATEGORIES };
  if (path.startsWith('catalog/admin/products?')) {
    return page(
      PRODUCTS,
      (row) => row.productId,
      (row) => row.name,
    );
  }
  if (path.startsWith('storefront/admin/link-pages?')) {
    return page(
      PAGES,
      (row) => row.ref,
      (row) => row.title,
    );
  }
  return null;
}
