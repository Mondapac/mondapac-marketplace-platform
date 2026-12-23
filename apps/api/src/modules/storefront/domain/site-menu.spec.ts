import type { Problems } from './fields';
import type { Placement } from './placements';
import {
  DEFAULT_SITE_MENUS,
  OPEN_SITE_MENUS,
  SITE_MENUS,
  parseSiteMenu,
  readStoredSiteMenu,
  sameSiteMenu,
  siteMenuChanges,
  siteMenuCounts,
  siteMenuFromNavigation,
  siteMenuLinkStatus,
  siteMenuTextsByPath,
  sitePageName,
  type BrowseMenuDocument,
  type LeftMenuDocument,
  type SiteMenu,
} from './site-menu';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const link = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: null,
  icon: null,
  target: { kind: 'site-page', key: 'offers' },
  shown: true,
  ...over,
});
const category = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id,
  categoryId: uuid(n),
  label: null,
  shown: true,
  ...over,
});
const problemsOf = (menu: SiteMenu, raw: unknown): Problems => {
  const problems: Problems = [];
  const document = parseSiteMenu(problems, '', menu, raw);
  expect(document === null).toBe(problems.length > 0);
  return problems;
};
const left = (items: unknown[], showMoreAfter: unknown = null) => ({ items, showMoreAfter });
const browse = (shortcuts: unknown[], items: unknown[] = [], automatic: unknown = false) => ({
  shortcuts,
  categories: { automatic, items },
});

describe('the site menu documents', () => {
  it('keeps the defaults as they are, and both menus are open', () => {
    for (const menu of SITE_MENUS) {
      expect(readStoredSiteMenu(menu, DEFAULT_SITE_MENUS[menu])).toEqual(DEFAULT_SITE_MENUS[menu]);
    }
    expect([...OPEN_SITE_MENUS]).toEqual(['left', 'browse']);
  });

  it('takes all four item types, a label for a custom link only when there is one', () => {
    const custom = { kind: 'external', url: 'https://example.com/a', newTab: true };
    expect(
      problemsOf(
        'left',
        left([
          link('page'),
          link('category', { target: { kind: 'category', id: uuid(1) } }),
          link('product', { target: { kind: 'product', id: uuid(2) } }),
          link('custom', { target: custom, label: 'Partner' }),
        ]),
      ),
    ).toEqual([]);
    expect(problemsOf('left', left([link('custom', { target: custom })]))).toEqual([
      { path: 'items[0].label', code: 'required' },
    ]);
  });

  it.each([
    ['a second use of an id', left([link('a'), link('a')]), 'items[1].id', 'duplicate'],
    ['thirteen items', left(Array.from({ length: 13 }, (_, n) => link(`i${n}`))), 'items', 'count'],
    ['markup', left([link('a', { label: '<b>x</b>' })]), 'items[0].label', 'markup'],
    ['41 characters', left([link('a', { label: 'x'.repeat(41) })]), 'items[0].label', 'length'],
    ['a stray field', left([link('a', { badge: 'New' })]), 'items[0].badge', 'unknown-field'],
    ['a line above the first item', left([link('a')], 0), 'showMoreAfter', 'range'],
    ['a line past the last item', left([link('a')], 2), 'showMoreAfter', 'range'],
    ['a line in an empty menu', left([], 1), 'showMoreAfter', 'range'],
    [
      'an http link',
      left([
        link('a', { label: 'x', target: { kind: 'external', url: 'http://x.au', newTab: true } }),
      ]),
      'items[0].target.url',
      'format',
    ],
  ])('refuses %s in the left menu', (_name, raw, path, code) => {
    expect(problemsOf('left', raw)).toEqual([{ path, code }]);
  });

  it.each([
    [
      'nine shortcuts',
      browse(Array.from({ length: 9 }, (_, n) => link(`s${n}`))),
      'shortcuts',
      'count',
    ],
    [
      'a category twice',
      browse([], [category('a', 1), category('b', 1)]),
      'categories.items[1].categoryId',
      'duplicate',
    ],
    [
      'an id a shortcut has',
      browse([link('a')], [category('a', 1)]),
      'categories.items[0].id',
      'duplicate',
    ],
    ['no switch', browse([], [], 'yes'), 'categories.automatic', 'type'],
    [
      '31 categories',
      browse(
        [],
        Array.from({ length: 31 }, (_, n) => category(`c${n}`, n)),
      ),
      'categories.items',
      'count',
    ],
  ])('refuses %s in the Browse menu', (_name, raw, path, code) => {
    expect(problemsOf('browse', raw)).toEqual([{ path, code }]);
  });

  it("refuses the other menu's document", () => {
    expect(readStoredSiteMenu('left', DEFAULT_SITE_MENUS.browse)).toBeNull();
    expect(readStoredSiteMenu('browse', DEFAULT_SITE_MENUS.left)).toBeNull();
    expect(readStoredSiteMenu('left', null)).toBeNull();
  });

  it('counts what differs, and tells the same document whatever its key order', () => {
    const before = readStoredSiteMenu('left', left([link('a'), link('b'), link('c')]))!;
    const after = readStoredSiteMenu(
      'left',
      left([link('c'), link('b', { shown: false }), link('d')], 2),
    )!;
    expect(siteMenuChanges(before, after)).toEqual({
      added: 1,
      removed: 1,
      changed: 1,
      reordered: true,
      settings: true,
    });
    // As PostgreSQL gives it back: keys in another order.
    const stored = left([
      {
        shown: true,
        target: { key: 'offers', kind: 'site-page' },
        icon: null,
        label: null,
        id: 'a',
      },
    ]);
    expect(
      sameSiteMenu(
        readStoredSiteMenu('left', stored)!,
        readStoredSiteMenu('left', left([link('a')]))!,
      ),
    ).toBe(true);
  });

  it('counts the chosen categories only while they are not automatic', () => {
    const items = [category('a', 1), category('b', 2)];
    const manual = readStoredSiteMenu('browse', browse([link('s')], items))!;
    const automatic = readStoredSiteMenu('browse', browse([link('s')], items, true))!;
    expect(siteMenuCounts(manual)).toEqual({ links: 1, categories: 2 });
    expect(siteMenuCounts(automatic)).toEqual({ links: 1, categories: null });
    expect(siteMenuTextsByPath(DEFAULT_SITE_MENUS.browse)).toEqual({
      'shortcuts[0].label': 'Special prices',
    });
  });

  it('hides a typed path to a page that is not live, like the page itself', () => {
    const facts = {
      publishedInfoPages: new Set<string>(),
      liveLandingPages: new Set<string>(),
      categories: null,
      products: null,
    };
    const path = (to: string) => ({ kind: 'path' as const, path: to, newTab: false });
    expect(siteMenuLinkStatus(path('/recipes'), facts)).toBe('page-not-live');
    expect(siteMenuLinkStatus(path('/offers'), facts)).toBe('live');
    expect(siteMenuLinkStatus({ kind: 'category', id: uuid(1) }, facts)).toBe('unknown');
  });
});

describe('a menu read from the older navigation page', () => {
  let next = 0;
  const entry = (config: Record<string, unknown>, enabled = true): Placement => ({
    id: uuid((next += 1)),
    module: 'nav-link',
    enabled,
    revision: 1,
    config,
  });
  const rail = (label: string, target: Record<string, unknown>, enabled = true, icon?: string) =>
    entry({ label, target, ...(icon === undefined ? {} : { icon }) }, enabled);
  const convert = (...entries: Placement[]) => {
    const document = siteMenuFromNavigation('left', { rail: entries }) as LeftMenuDocument;
    // Whatever the older form accepted, the new editor can save again.
    expect(readStoredSiteMenu('left', document)).toEqual(document);
    return document;
  };
  const drawer = (...entries: Placement[]) => {
    const document = siteMenuFromNavigation('browse', {
      'drawer-categories': entries,
    }) as BrowseMenuDocument;
    expect(readStoredSiteMenu('browse', document)).toEqual(document);
    return document;
  };

  it('keeps order, icons, switches and own labels, and turns a known address into its page', () => {
    const document = convert(
      rail('Home', { kind: 'system-page', key: 'home' }, true, 'home'),
      rail('Our shops', { kind: 'system-page', key: 'sellers' }, false),
      rail('Sell with us', { kind: 'path', path: '/sell' }),
      rail('Eid', { kind: 'page', id: uuid(0xa1) }),
      rail('Meat', { kind: 'category', id: uuid(0xc1) }),
      rail('Search', { kind: 'system-page', key: 'search' }),
    );
    expect(document.showMoreAfter).toBeNull();
    expect(document.items).toEqual([
      link('home', { icon: 'home', target: { kind: 'site-page', key: 'home' } }),
      link('sellers', {
        label: 'Our shops',
        shown: false,
        target: { kind: 'site-page', key: 'sellers' },
      }),
      link('become-seller', { target: { kind: 'site-page', key: 'become-seller' } }),
      link('page-80000000000000a1', {
        label: 'Eid',
        target: { kind: 'landing-page', id: uuid(0xa1) },
      }),
      link('category-80000000000000c1', {
        label: 'Meat',
        target: { kind: 'category', id: uuid(0xc1) },
      }),
      link('link', { label: 'Search', target: { kind: 'path', path: '/search', newTab: false } }),
    ]);
    expect(sitePageName(document.items[2]!.target)).toBe('Sell with us');
  });

  it('makes a valid document of labels and paths the new editor would refuse', () => {
    const document = convert(
      rail('<b>Deals</b>', { kind: 'path', path: '/offers//today' }),
      rail('<>', { kind: 'path', path: '/offers//today' }),
    );
    expect(document.items.map(({ id, label, target }) => [id, label, target])).toEqual([
      ['link', 'bDeals/b', { kind: 'path', path: '/offers/today', newTab: false }],
      ['link-2', '/offers/today', { kind: 'path', path: '/offers/today', newTab: false }],
    ]);
  });

  it('leaves out a page with no address of its own, and is the default when nothing is left', () => {
    const product = rail('Product', { kind: 'system-page', key: 'product' });
    expect(convert(product)).toEqual(DEFAULT_SITE_MENUS.left);
    expect(convert()).toEqual(DEFAULT_SITE_MENUS.left);
  });

  it('gives the same document for the same content, whatever the entries were numbered', () => {
    const make = () =>
      convert(
        rail('Offers', { kind: 'system-page', key: 'offers' }),
        rail('Offers again', { kind: 'path', path: '/offers' }),
      );
    expect(make()).toEqual(make());
    expect(make().items.map((item) => item.id)).toEqual(['offers', 'offers-2']);
  });

  it('keeps the Browse categories, each once, by its first entry that is switched on', () => {
    const document = drawer(
      entry({ categoryId: uuid(1) }, false),
      entry({ categoryId: uuid(2), label: 'Fresh meat' }),
      entry({ categoryId: uuid(1), label: 'Fish' }),
      entry({ categoryId: uuid(3) }, false),
      entry({ categoryId: uuid(2) }),
    );
    expect(document.shortcuts).toEqual(DEFAULT_SITE_MENUS.browse.shortcuts);
    expect(document.categories).toEqual({
      automatic: false,
      items: [
        category('category-8000000000000002', 2, { label: 'Fresh meat' }),
        category('category-8000000000000001', 1, { label: 'Fish' }),
        category('category-8000000000000003', 3, { shown: false }),
      ],
    });
  });

  it('is automatic when no category was switched on, and keeps the list', () => {
    expect(drawer()).toEqual(DEFAULT_SITE_MENUS.browse);
    const off = drawer(entry({ categoryId: uuid(1) }, false));
    expect(off.categories.automatic).toBe(true);
    expect(off.categories.items).toHaveLength(1);
  });
});
