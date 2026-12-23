import type { Problems } from './fields';
import {
  EMPTY_MENU,
  MENU_LIMITS,
  linkCount,
  menuChanges,
  menuFromCategories,
  menuImages,
  menuTargets,
  menuTextsByPath,
  missingForPublish,
  parseMenu,
  readStoredMenu,
} from './mega-menu';
import {
  MENU_FIXED_PAGES,
  MENU_ITEM_TYPE_OF,
  MENU_TARGET_KINDS,
  menuLinkStatus,
  type MenuCategory,
  type MenuLinkFacts,
  type MenuTarget,
} from './link-targets';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const MEAT = uuid(1);
const LAMB = uuid(2);
const PAGE = uuid(3);
const IMAGE = uuid(4);

const link = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: null,
  target: { kind: 'product', id: LAMB },
  ...over,
});
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: null,
  shown: true,
  target: { kind: 'category', id: MEAT },
  panel: null,
  ...over,
});
const banner = {
  id: 'banner',
  image: { ref: IMAGE, alt: 'A lamb roast' },
  title: 'Weekend roast',
  text: null,
  linkLabel: 'See offers',
  target: { kind: 'site-page', key: 'offers' },
};

/** One menu with every panel, column and target kind. */
const full = {
  items: [
    item('meat', {
      panel: {
        kind: 'columns-banner',
        columns: [
          { id: 'cuts', kind: 'category', title: null, categoryId: MEAT, limit: 6 },
          {
            id: 'more',
            kind: 'links',
            title: 'More',
            links: [
              link('lamb'),
              link('help', { target: { kind: 'info-page', key: 'help' } }),
              link('ramadan', { target: { kind: 'landing-page', id: PAGE } }),
            ],
          },
        ],
        banner,
      },
    }),
    item('tiles', {
      label: 'Gifts',
      target: null,
      panel: {
        kind: 'tiles',
        tiles: ['a', 'b', 'c'].map((id) => ({
          ...link(`tile-${id}`),
          image: id === 'a' ? { ref: IMAGE, alt: 'A gift box' } : null,
        })),
      },
    }),
    item('about', {
      label: 'About',
      target: null,
      panel: {
        kind: 'list',
        links: [
          link('blog', { label: 'Blog', target: { kind: 'path', path: '/blog', newTab: false } }),
          link('partner', {
            label: 'Partner',
            target: { kind: 'external', url: 'https://example.com/', newTab: true },
          }),
        ],
      },
    }),
    item('offers', { target: { kind: 'site-page', key: 'offers' } }),
  ],
};

const problemsOf = (raw: unknown): Problems => {
  const problems: Problems = [];
  const parsed = parseMenu(problems, '', raw);
  expect(parsed === null).toBe(problems.length > 0);
  return problems;
};
const parsed = (raw: unknown) => {
  const problems: Problems = [];
  const document = parseMenu(problems, '', raw);
  if (document === null) throw new Error(JSON.stringify(problems));
  return document;
};

describe('mega menu document', () => {
  it('accepts every panel, column and target kind and reads the stored form back unchanged', () => {
    const document = parsed(full);
    expect(document).toEqual(full);
    expect(readStoredMenu(JSON.parse(JSON.stringify(document)))).toEqual(document);
    expect(readStoredMenu({ items: 'x' })).toBeNull();
    expect(parsed({ items: [] })).toEqual(EMPTY_MENU);
  });

  it('maps every target kind to one of the four item types', () => {
    expect(Object.keys(MENU_ITEM_TYPE_OF).sort()).toEqual([...MENU_TARGET_KINDS].sort());
    expect(new Set(Object.values(MENU_ITEM_TYPE_OF))).toEqual(
      new Set(['page', 'category', 'product', 'custom-link']),
    );
  });

  it('offers the blog as a live site page (blog upgrade PR 4.4)', () => {
    expect(MENU_FIXED_PAGES).toContainEqual({
      kind: 'site-page',
      key: 'blog',
      title: 'Blog',
      path: '/blog',
      live: true,
    });
  });

  it('has an English name for every page with a fixed address', () => {
    expect(MENU_FIXED_PAGES.length).toBeGreaterThan(20);
    for (const page of MENU_FIXED_PAGES)
      expect([page.key, page.title]).not.toEqual([page.key, page.key]);
  });

  it.each([
    ['an unknown key', { items: [], extra: 1 }, 'extra', 'unknown-field'],
    ['a second use of an id', { items: [item('a'), item('a')] }, 'items[1].id', 'duplicate'],
    [
      'a custom link with no label',
      { items: [item('a', { target: { kind: 'path', path: '/blog', newTab: false } })] },
      'items[0].label',
      'required',
    ],
    [
      'no label and no target',
      { items: [item('a', { target: null })] },
      'items[0].label',
      'required',
    ],
    ['a long label', { items: [item('a', { label: 'x'.repeat(25) })] }, 'items[0].label', 'length'],
    // A direction override would reorder the text around it, in Persian and Arabic too.
    [
      'a direction override',
      { items: [item('a', { label: 'Off\u202Eers' })] },
      'items[0].label',
      'format',
    ],
    ['markup', { items: [item('a', { label: '<b>x</b>' })] }, 'items[0].label', 'markup'],
    [
      'an unknown page',
      { items: [item('a', { target: { kind: 'site-page', key: 'nowhere' } })] },
      'items[0].target.key',
      'enum',
    ],
    [
      'a script address',
      {
        items: [
          item('a', {
            label: 'A',
            target: { kind: 'external', url: 'javascript:x', newTab: false },
          }),
        ],
      },
      'items[0].target.url',
      'format',
    ],
    [
      'a protocol-relative path',
      {
        items: [
          item('a', {
            label: 'A',
            target: { kind: 'path', path: '//evil.example', newTab: false },
          }),
        ],
      },
      'items[0].target.path',
      'format',
    ],
    [
      'eleven items',
      { items: Array.from({ length: 11 }, (_, n) => item(`i${n}`)) },
      'items',
      'count',
    ],
    [
      'six columns',
      {
        items: [
          item('a', {
            panel: {
              kind: 'columns',
              columns: Array.from({ length: 6 }, (_, n) => ({
                id: `c${n}`,
                kind: 'category',
                title: null,
                categoryId: MEAT,
                limit: 1,
              })),
            },
          }),
        ],
      },
      'items[0].panel.columns',
      'count',
    ],
    [
      'an automatic column of eleven',
      {
        items: [
          item('a', {
            panel: {
              kind: 'columns',
              columns: [{ id: 'c', kind: 'category', title: null, categoryId: MEAT, limit: 11 }],
            },
          }),
        ],
      },
      'items[0].panel.columns[0].limit',
      'range',
    ],
    [
      'a picture that is no library image',
      {
        items: [
          item('a', {
            panel: {
              kind: 'columns-banner',
              columns: [],
              banner: { ...banner, image: { ref: 'eid', alt: 'x' } },
            },
          }),
        ],
      },
      'items[0].panel.banner.image.ref',
      'format',
    ],
  ])('refuses %s', (_name, raw, path, code) => {
    expect(problemsOf(raw)).toContainEqual({ path, code });
  });

  it('counts an automatic column with its limit and refuses more than 150 entries', () => {
    // Four targets of the first item, plus the five extra places of its automatic column.
    expect(linkCount(parsed(full))).toBe(menuTargets(parsed(full)).length + 5);
    const columns = (n: number) => ({
      items: Array.from({ length: n }, (_, i) =>
        item(`i${i}`, {
          panel: {
            kind: 'columns',
            columns: Array.from({ length: 5 }, (_unused, c) => ({
              id: `i${i}-c${c}`,
              kind: 'category',
              title: null,
              categoryId: MEAT,
              limit: 9,
            })),
          },
        }),
      ),
    });
    expect(linkCount(parsed(columns(3)))).toBe(138);
    expect(problemsOf(columns(4))).toEqual([{ path: 'items', code: 'too-many-links' }]);
  });

  it('keeps the largest document it accepts within its size limit', () => {
    // 150 entries with the longest labels and outside links: far over any real menu.
    const wide = {
      items: Array.from({ length: 3 }, (_, i) =>
        item(`i${i}`, {
          label: '木'.repeat(24),
          panel: {
            kind: 'columns',
            columns: Array.from({ length: 5 }, (_unused, c) => ({
              id: `i${i}-c${c}`,
              kind: 'links',
              title: '木'.repeat(40),
              links: Array.from({ length: 9 }, (_none, n) => ({
                id: `i${i}-c${c}-l${n}`,
                label: '木'.repeat(40),
                target: {
                  kind: 'external',
                  url: `https://example.com/${'a'.repeat(280)}`,
                  newTab: true,
                },
              })),
            })),
          },
        }),
      ),
    };
    expect(problemsOf(wide)).toEqual([{ path: '', code: 'size' }]);
    expect(MENU_LIMITS.documentBytes).toBe(65_536);
  });

  it('names each place a publish still needs, and nothing for a whole menu', () => {
    expect(missingForPublish(parsed(full))).toEqual([]);
    expect(missingForPublish(EMPTY_MENU)).toEqual([{ path: 'items', code: 'incomplete' }]);
    const draft = parsed({
      items: [
        item('a', { label: 'A', target: null }),
        item('b', { panel: { kind: 'columns', columns: [] } }),
        item('c', {
          panel: {
            kind: 'columns-banner',
            columns: [{ id: 'own', kind: 'links', title: 'Own', links: [] }],
            banner: null,
          },
        }),
        item('d', { panel: { kind: 'tiles', tiles: [{ ...link('one'), image: null }] } }),
        item('e', { panel: { kind: 'list', links: [] } }),
      ],
    });
    expect(missingForPublish(draft).map((entry) => entry.path)).toEqual([
      'items[0].target',
      'items[1].panel.columns',
      'items[2].panel.columns[0].links',
      'items[2].panel.banner',
      'items[3].panel.tiles',
      'items[4].panel.links',
    ]);
  });

  it('keeps an item that is switched off, unfinished or not, but asks for one that is on', () => {
    const off = item('off', { shown: false, target: null, label: 'Later' });
    expect(parsed({ items: [item('meat'), off] }).items[1]!.shown).toBe(false);
    expect(missingForPublish(parsed({ items: [item('meat'), off] }))).toEqual([]);
    expect(missingForPublish(parsed({ items: [off] }))).toEqual([
      { path: 'items', code: 'incomplete' },
    ]);
    expect(problemsOf({ items: [item('meat', { shown: 'yes' })] })).toHaveLength(1);
  });

  it('reads an item stored before the switch as shown', () => {
    const old: Record<string, unknown> = { ...item('meat') };
    delete old['shown'];
    expect(readStoredMenu({ items: [old] })).toEqual({ items: [item('meat')] });
  });

  it('lists the texts and pictures by their path', () => {
    const document = parsed(full);
    expect(menuTextsByPath(document)).toMatchObject({
      'items[0].panel.columns[1].title': 'More',
      'items[0].panel.banner.image.alt': 'A lamb roast',
      'items[1].label': 'Gifts',
      'items[1].panel.tiles[0].image.alt': 'A gift box',
      'items[2].panel.links[0].label': 'Blog',
    });
    expect(menuImages(document)).toEqual([
      { path: 'items[0].panel.banner.image.ref', ref: IMAGE },
      { path: 'items[1].panel.tiles[0].image.ref', ref: IMAGE },
    ]);
  });

  it('counts what changed between two versions by bar item', () => {
    const a = parsed({ items: [item('a'), item('b'), item('c')] });
    const b = parsed({ items: [item('c'), item('a', { label: 'New' }), item('d')] });
    expect(menuChanges(a, b)).toEqual({ added: 1, removed: 1, changed: 1, reordered: true });
    expect(menuChanges(a, a)).toEqual({ added: 0, removed: 0, changed: 0, reordered: false });
  });
});

describe('mega menu link status', () => {
  const category = (id: string, inMenu: boolean): MenuCategory => ({
    id,
    parentId: null,
    slug: 's',
    name: 'n',
    inMenu,
  });
  const facts: MenuLinkFacts = {
    publishedInfoPages: new Set(['help']),
    liveLandingPages: new Set([PAGE]),
    categories: new Map([
      [MEAT, category(MEAT, true)],
      [LAMB, category(LAMB, false)],
    ]),
    products: new Set([LAMB]),
  };
  it.each<[MenuTarget, string]>([
    [{ kind: 'site-page', key: 'offers' }, 'live'],
    [{ kind: 'site-page', key: 'gift-cards' }, 'page-not-live'],
    [{ kind: 'info-page', key: 'help' }, 'live'],
    [{ kind: 'info-page', key: 'about' }, 'page-not-live'],
    [{ kind: 'landing-page', id: PAGE }, 'live'],
    [{ kind: 'landing-page', id: MEAT }, 'page-not-live'],
    [{ kind: 'category', id: MEAT }, 'live'],
    // Hidden from menus, or with nothing to buy: catalog's one answer.
    [{ kind: 'category', id: LAMB }, 'category-hidden'],
    [{ kind: 'category', id: PAGE }, 'category-hidden'],
    [{ kind: 'product', id: LAMB }, 'live'],
    [{ kind: 'product', id: MEAT }, 'product-not-live'],
    [{ kind: 'path', path: '/x', newTab: false }, 'live'],
    [{ kind: 'external', url: 'https://example.com/', newTab: false }, 'live'],
  ])('%j is %s', (target, status) => {
    expect(menuLinkStatus(target, facts)).toBe(status);
  });

  it('is unknown, never guessed, when catalog cannot answer', () => {
    const down = { ...facts, categories: null, products: null };
    expect(menuLinkStatus({ kind: 'category', id: MEAT }, down)).toBe('unknown');
    expect(menuLinkStatus({ kind: 'product', id: LAMB }, down)).toBe('unknown');
  });
});

describe('a menu from the category tree', () => {
  const row = (n: number, parent: number | null, inMenu = true): MenuCategory => ({
    id: uuid(n),
    parentId: parent === null ? null : uuid(parent),
    slug: `c-${n}`,
    name: `C ${n}`,
    inMenu,
  });

  it('makes columns of subcategories that have their own, one column of leaves, or a link', () => {
    const document = menuFromCategories([
      row(1, null),
      row(11, 1),
      row(111, 11),
      row(12, 1),
      row(2, null),
      row(21, 2),
      row(3, null),
      row(31, 3, false),
      row(4, null, false),
    ]);
    expect(
      document.items.map((entry) => [
        entry.target,
        entry.panel?.kind === 'columns'
          ? entry.panel.columns.map((c) => (c.kind === 'category' ? c.categoryId : c.id))
          : null,
      ]),
    ).toEqual([
      [{ kind: 'category', id: uuid(1) }, [uuid(11)]],
      [{ kind: 'category', id: uuid(2) }, [uuid(2)]],
      [{ kind: 'category', id: uuid(3) }, null],
    ]);
    expect(parsed(document)).toEqual(document);
    expect(missingForPublish(document)).toEqual([]);
  });

  it('stays inside every limit for a very large tree', () => {
    const rows: MenuCategory[] = [];
    for (let main = 1; main <= 14; main += 1) {
      rows.push(row(main * 1000, null));
      for (let child = 1; child <= 8; child += 1) {
        rows.push(row(main * 1000 + child * 10, main * 1000));
        rows.push(row(main * 1000 + child * 10 + 1, main * 1000 + child * 10));
      }
    }
    const document = parsed(menuFromCategories(rows));
    expect(document.items).toHaveLength(10);
    expect(linkCount(document)).toBeLessThanOrEqual(150);
  });

  it('is empty when no category is in the menu', () => {
    expect(menuFromCategories([row(1, null, false)])).toEqual(EMPTY_MENU);
  });
});
