import { describe, expect, it, vi } from 'vitest';
import {
  MAX_TREE_ROWS,
  categoryOf,
  depthOf,
  findInTree,
  topCategories,
  trailOf,
  treeOf,
} from '../src/storefront/category-tree.ts';
import { departmentsOf } from '../src/storefront/departments.ts';
import {
  browseCategoriesOf,
  browseShortcutsOf,
  leftMenuOf,
  MAX_BROWSE_CATEGORIES,
  MAX_BROWSE_SHORTCUTS,
  MAX_LEFT_MENU_LINKS,
} from '../src/storefront/site-menus.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import { SAMPLE_CONTENT } from '../src/storefront/sample-home.ts';
import { MAX_POPULAR_SEARCHES, popularSearchesOf } from '../src/storefront/search-settings.ts';
import { loadShellContent, shellFrom } from '../src/storefront/shell-source.ts';

const MEAT = '0b5e1c3a-0000-4000-8000-000000000001';
const LAMB = '0b5e1c3a-0000-4000-8000-000000000002';
const BAKERY = '0b5e1c3a-0000-4000-8000-000000000003';
const GONE = '0b5e1c3a-0000-4000-8000-0000000000ff';

/** The live tree as `GET catalog/categories` answers it: depth first. */
const TREE = {
  locale: 'en',
  categories: [
    { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', depth: 0, position: 0 },
    { id: LAMB, parentId: MEAT, slug: 'lamb', name: 'Lamb', depth: 1, position: 0 },
    { id: BAKERY, parentId: null, slug: 'bakery', name: 'Bakery', depth: 0, position: 1 },
  ],
};

/** A `GET storefront/menus` answer with these left links and chosen Browse categories. */
const menus = (lists: {
  links?: unknown[];
  shortcuts?: unknown[];
  categories?: unknown[] | null;
}) => ({
  language: null,
  left: { version: 1, links: lists.links ?? [], showMoreAfter: null },
  browse: {
    version: 1,
    shortcuts: lists.shortcuts ?? [],
    categories:
      lists.categories === undefined || lists.categories === null
        ? { automatic: true, items: [] }
        : { automatic: false, items: lists.categories },
  },
});
const entry = (categoryId: unknown, label: string | null = null) => ({
  id: `m-${String(categoryId)}`,
  categoryId,
  label,
  href: '/c/x',
});
const EMPTY_NAV = menus({});
const ok = (body: unknown): ApiRead<unknown> => ({ kind: 'ok', body });
const FAILED: ApiRead<unknown> = { kind: 'failed', status: 500 };

describe('category tree', () => {
  const rows = treeOf(TREE)!;

  it('keeps valid rows and drops a bad one or a repeat', () => {
    const body = {
      categories: [
        ...TREE.categories,
        { id: 'not-a-uuid', parentId: null, slug: 'x', name: 'X' },
        { id: GONE, parentId: null, slug: 'Bad Slug', name: 'Bad' },
        { id: GONE, parentId: 7, slug: 'seven', name: 'Seven' },
        { id: GONE, parentId: null, slug: 'nameless', name: '  ' },
        { id: MEAT, parentId: null, slug: 'again', name: 'Again' },
        'junk',
      ],
    };
    expect(treeOf(body)!.map((r) => r.slug)).toEqual(['meat', 'lamb', 'bakery']);
  });

  it('is not a tree when the body has no category list', () => {
    expect(treeOf(null)).toBeNull();
    expect(treeOf({ categories: 'x' })).toBeNull();
    expect(treeOf({ categories: [] })).toEqual([]);
  });

  it('builds the top level with direct children and the department of each id', () => {
    expect(topCategories(rows)).toEqual([
      {
        code: 'meat',
        name: 'Meat',
        shortName: 'Meat',
        children: [{ code: 'lamb', name: 'Lamb' }],
      },
      { code: 'bakery', name: 'Bakery', shortName: 'Bakery', children: [] },
    ]);
    expect(departmentsOf(rows).get(LAMB)).toBe('meat');
    expect(categoryOf(rows, rows[0]!, 'Fresh meat').name).toBe('Fresh meat');
  });

  it('finds a slug, its child and nothing for an unknown one', () => {
    expect(findInTree(rows, 'meat')?.node.id).toBe(MEAT);
    expect(findInTree(rows, 'meat', 'lamb')?.child?.id).toBe(LAMB);
    expect(findInTree(rows, 'lamb')?.node.id).toBe(LAMB);
    expect(findInTree(rows, 'meat', 'bakery')).toBeUndefined();
    expect(findInTree(rows, 'nope')).toBeUndefined();
  });
});

describe('category tree menu flags and page facts (categories C6)', () => {
  const CHOPS = '0b5e1c3a-0000-4000-8000-000000000020';
  const OFF = '0b5e1c3a-0000-4000-8000-000000000021';
  const flagged = treeOf({
    categories: [
      { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', inMenu: true },
      {
        id: LAMB,
        parentId: MEAT,
        slug: 'lamb',
        name: 'Lamb',
        inMenu: true,
        hasLiveProducts: true,
        shortDescription: 'Fresh lamb',
        seo: { title: 'Lamb cuts', description: 42, noindex: true },
      },
      { id: CHOPS, parentId: LAMB, slug: 'chops', name: 'Chops', inMenu: true },
      { id: OFF, parentId: MEAT, slug: 'off', name: 'Off', inMenu: false },
      { id: BAKERY, parentId: null, slug: 'bakery', name: 'Bakery', inMenu: false },
    ],
  })!;

  it('keeps the fields of the right type only', () => {
    const lamb = flagged.find((r) => r.slug === 'lamb');
    expect(lamb).toMatchObject({
      inMenu: true,
      hasLiveProducts: true,
      shortDescription: 'Fresh lamb',
      seo: { title: 'Lamb cuts', noindex: true },
    });
    expect(lamb?.seo).not.toHaveProperty('description');
    // An older answer without the flag counts as shown.
    expect(treeOf(TREE)!.every((r) => r.inMenu)).toBe(true);
  });

  it('offers only shown categories in menus, but finds every one by slug', () => {
    expect(topCategories(flagged)).toEqual([
      { code: 'meat', name: 'Meat', shortName: 'Meat', children: [{ code: 'lamb', name: 'Lamb' }] },
    ]);
    expect(findInTree(flagged, 'off')?.node.id).toBe(OFF);
    expect(findInTree(flagged, 'bakery')?.node.id).toBe(BAKERY);
  });

  it('gives the trail of ancestors and the depth', () => {
    const chops = flagged.find((r) => r.slug === 'chops')!;
    expect(trailOf(flagged, chops).map((r) => r.slug)).toEqual(['meat', 'lamb']);
    expect(depthOf(flagged, chops)).toBe(2);
    expect(trailOf(flagged, flagged[0]!)).toEqual([]);
  });
});

describe('category tree depth and size', () => {
  const CHOPS = '0b5e1c3a-0000-4000-8000-000000000010';
  const DEEP_LAMB = '0b5e1c3a-0000-4000-8000-000000000011';
  const TOP_LAMB = '0b5e1c3a-0000-4000-8000-000000000012';
  const rows = treeOf({
    categories: [
      ...TREE.categories,
      { id: CHOPS, parentId: LAMB, slug: 'chops', name: 'Chops' },
      { id: DEEP_LAMB, parentId: BAKERY, slug: 'lamb-pies', name: 'Lamb pies' },
      { id: TOP_LAMB, parentId: null, slug: 'lamb-pies', name: 'Lamb pies (top)' },
    ],
  })!;

  it('finds a grandchild by its own slug and under its parent', () => {
    expect(findInTree(rows, 'chops')?.node.id).toBe(CHOPS);
    expect(findInTree(rows, 'lamb', 'chops')?.child?.id).toBe(CHOPS);
    // A grandchild is not a subcategory of the top level.
    expect(findInTree(rows, 'meat', 'chops')).toBeUndefined();
  });

  it('prefers the top level when a deeper category has the same slug', () => {
    expect(findInTree(rows, 'lamb-pies')?.node.id).toBe(TOP_LAMB);
  });

  it('refuses a subcategory that belongs to another parent', () => {
    expect(findInTree(rows, 'bakery', 'lamb')).toBeUndefined();
    expect(findInTree(rows, 'meat', 'lamb-pies')).toBeUndefined();
  });

  it('reads at most MAX_TREE_ROWS rows', () => {
    const many = Array.from({ length: MAX_TREE_ROWS + 10 }, (_, i) => ({
      id: `0b5e1c3a-0000-4000-8000-${String(i).padStart(12, '0')}`,
      parentId: null,
      slug: `c${i}`,
      name: `C ${i}`,
    }));
    expect(treeOf({ categories: many })).toHaveLength(MAX_TREE_ROWS);
  });
});

describe('Browse menu categories', () => {
  const rows = treeOf(TREE)!;

  it('reads the chosen list in order, with labels and subcategories', () => {
    const result = browseCategoriesOf(
      menus({ categories: [entry(BAKERY), entry(MEAT, 'Butcher')] }),
      rows,
    )!;
    expect(result.map((c) => c.name)).toEqual(['Bakery', 'Butcher']);
    expect(result[1]?.children).toEqual([{ code: 'lamb', name: 'Lamb' }]);
  });

  it('drops an entry whose category is gone, a repeat and a malformed entry', () => {
    const body = menus({
      categories: [entry(GONE), entry(MEAT), entry(MEAT, 'Again'), entry(7), 'junk'],
    });
    expect(browseCategoriesOf(body, rows)!.map((c) => c.code)).toEqual(['meat']);
  });

  it('reads at most MAX_BROWSE_CATEGORIES entries', () => {
    const body = menus({
      categories: [
        ...Array.from({ length: MAX_BROWSE_CATEGORIES }, () => entry(GONE)),
        entry(MEAT),
      ],
    });
    expect(browseCategoriesOf(body, rows)).toEqual([]);
  });

  it('is empty for the automatic list, and not a menus answer when the body is not one', () => {
    expect(browseCategoriesOf(EMPTY_NAV, rows)).toEqual([]);
    expect(browseCategoriesOf({ kind: 'page', page: {} }, rows)).toBeNull();
    expect(browseCategoriesOf('x', rows)).toBeNull();
  });
});

describe('left menu', () => {
  const link = (fields: Record<string, unknown>, id = 'l1') => ({ id, icon: null, ...fields });

  it('keeps the published links in order, each with the address the API built', () => {
    const body = menus({
      links: [
        link({ label: 'Fresh meat', icon: 'meat', href: '/c/meat' }, 'a'),
        link({ label: 'Sellers', href: '/sellers', ownName: true }, 'b'),
        link({ label: 'Eid', icon: 'tax', href: '/l/eid' }, 'c'),
      ],
    });
    expect(leftMenuOf(body)).toEqual([
      { id: 'a', href: '/c/meat', icon: 'meat', label: 'Fresh meat' },
      { id: 'b', href: '/sellers', icon: null, label: 'Sellers', message: 'rail.sellers' },
      // An icon the site does not draw is no icon.
      { id: 'c', href: '/l/eid', icon: null, label: 'Eid' },
    ]);
  });

  it("names a page by the site's own translation for its own name or its English name only", () => {
    const messageOf = (label: string, href: string, ownName = false) =>
      leftMenuOf(menus({ links: [link({ label, href, ownName })] }))[0]?.message;
    expect(messageOf('Offers', '/offers')).toBe('rail.offers');
    expect(messageOf('Sell with us', '/sell', true)).toBe('rail.sell');
    expect(messageOf('Deals', '/offers')).toBeUndefined();
    // A reviewed translation of the admin's label is shown as it is.
    expect(messageOf('پیشنهادها', '/offers')).toBeUndefined();
    expect(messageOf('Offers', '/sellers')).toBeUndefined();
    expect(messageOf('Brands', '/brands')).toBe('brands.title');
    expect(messageOf('Blog', '/blog')).toBe('blog.title');
    expect(messageOf('About us', '/about')).toBe('coming-soon.pages.about');
  });

  it('drops an entry without a label or a safe address, and caps the list', () => {
    const bad = [
      link({ label: 'Old answer', target: { kind: 'path', path: '/offers' } }),
      link({ label: ' ', href: '/offers' }),
      link({ label: 'Plain', href: 'http://example.com/', external: true, newTab: true }),
      link({ label: 'Out', href: '//example.com' }),
      link({ label: 'Script', href: 'javascript:alert(1)' }),
      'junk',
    ];
    expect(leftMenuOf(menus({ links: bad }))).toEqual([]);
    const many = Array.from({ length: 20 }, (_, n) => link({ label: `L${n}`, href: `/x${n}` }));
    expect(leftMenuOf(menus({ links: many }))).toHaveLength(MAX_LEFT_MENU_LINKS);
    expect(leftMenuOf('x')).toEqual([]);
  });

  it('keeps an https address outside the site, never named by a page of the site', () => {
    const [out, tab] = leftMenuOf(
      menus({
        links: [
          link({ label: 'Offers', href: 'https://example.com/offers', external: true }, 'o'),
          link({ label: 'Recipes', href: '/recipes', newTab: true }, 'r'),
        ],
      }),
    );
    expect(out).toEqual({
      id: 'o',
      href: 'https://example.com/offers',
      icon: null,
      label: 'Offers',
      external: true,
    });
    expect(tab).toMatchObject({ href: '/recipes', newTab: true, message: 'rail.recipes' });
  });

  it('marks the links below the Show more line, and none when nothing stays above it', () => {
    const links = ['/a', '/b', '/c'].map((href, n) => link({ label: href, href }, `l${n}`));
    const answer = (showMoreAfter: unknown, list: unknown[] = links) => ({
      ...menus({ links: list }),
      left: { version: 2, links: list, showMoreAfter },
    });
    expect(leftMenuOf(answer(1)).map((entry) => entry.more === true)).toEqual([false, true, true]);
    expect(leftMenuOf(answer(null)).some((entry) => entry.more === true)).toBe(false);
    expect(leftMenuOf(answer('2')).some((entry) => entry.more === true)).toBe(false);
    // The only link above the line was dropped: every link shows, with no button.
    const first = link({ label: ' ', href: '/a' }, 'x');
    expect(
      leftMenuOf(answer(1, [first, ...links.slice(1)])).some((entry) => entry.more === true),
    ).toBe(false);
  });

  it('reaches the shell without the category tree, and is absent when there is nothing to show', () => {
    const published = menus({ links: [link({ label: 'Sellers', href: '/sellers' })] });
    expect(shellFrom({ tree: FAILED, menus: ok(published) }).leftMenu).toHaveLength(1);
    for (const answer of [ok(EMPTY_NAV), ok('junk'), FAILED])
      expect(shellFrom({ tree: ok(TREE), menus: answer }).leftMenu).toBeUndefined();
  });
});

describe('Browse shortcuts (Menus PR 3.3)', () => {
  const link = (fields: Record<string, unknown>, id = 's1') => ({ id, icon: 'tag', ...fields });

  it('keeps the published shortcuts in order, named in the buyer language where the site has the name', () => {
    const body = menus({
      shortcuts: [
        link({ label: 'Special prices', href: '/offers' }, 'a'),
        link({ label: 'Offers', href: '/offers', ownName: true }, 'b'),
        link({ label: 'Fresh meat', href: '/c/meat', icon: 'meat' }, 'c'),
        link({ label: 'Blog', href: 'https://example.com/blog', external: true, icon: null }, 'd'),
      ],
    });
    expect(browseShortcutsOf(body)).toEqual([
      {
        id: 'a',
        href: '/offers',
        icon: 'tag',
        label: 'Special prices',
        message: 'browse.specials',
      },
      { id: 'b', href: '/offers', icon: 'tag', label: 'Offers', message: 'rail.offers' },
      { id: 'c', href: '/c/meat', icon: 'meat', label: 'Fresh meat' },
      { id: 'd', href: 'https://example.com/blog', icon: null, label: 'Blog', external: true },
    ]);
    // The drawer's own name only for its own address.
    expect(
      browseShortcutsOf(
        menus({ shortcuts: [link({ label: 'Special prices', href: '/sellers' })] }),
      ),
    ).toEqual([{ id: 's1', href: '/sellers', icon: 'tag', label: 'Special prices' }]);
  });

  it('drops an entry without a label or a safe address, and caps the list', () => {
    const bad = [
      link({ label: ' ', href: '/offers' }),
      link({ label: 'Out', href: '//example.com' }),
      link({ label: 'Script', href: 'javascript:alert(1)' }),
      'junk',
    ];
    expect(browseShortcutsOf(menus({ shortcuts: bad }))).toEqual([]);
    const many = Array.from({ length: 12 }, (_, n) => link({ label: `S${n}`, href: `/x${n}` }));
    expect(browseShortcutsOf(menus({ shortcuts: many }))).toHaveLength(MAX_BROWSE_SHORTCUTS);
  });

  it('is empty when the admin left none, and not a menus answer otherwise', () => {
    expect(browseShortcutsOf(EMPTY_NAV)).toEqual([]);
    expect(browseShortcutsOf('x')).toBeNull();
    expect(browseShortcutsOf({ browse: { categories: {} } })).toBeNull();
  });

  it('reaches the shell exactly as published; a failed read keeps the usual ones', () => {
    const published = menus({ shortcuts: [link({ label: 'Fresh meat', href: '/c/meat' })] });
    expect(shellFrom({ tree: FAILED, menus: ok(published) }).shortcuts).toHaveLength(1);
    expect(shellFrom({ tree: ok(TREE), menus: ok(EMPTY_NAV) }).shortcuts).toEqual([]);
    for (const answer of [ok('junk'), FAILED])
      expect(shellFrom({ tree: ok(TREE), menus: answer }).shortcuts).toBeUndefined();
  });
});

describe('popular searches', () => {
  const word = (text: unknown) => ({ kind: 'word', text });
  const category = (name: unknown, href: unknown) => ({ kind: 'category', name, href });

  it('sends a word to its search and a category to its own page, in the admin’s order', () => {
    expect(
      popularSearchesOf({
        popular: [word('Lamb & mint'), category('Bakery', '/c/bakery'), word('گوشت')],
      }),
    ).toEqual([
      { label: 'Lamb & mint', href: '/search?q=Lamb+%26+mint' },
      { label: 'Bakery', href: '/c/bakery' },
      { label: 'گوشت', href: `/search?q=${encodeURIComponent('گوشت')}` },
    ]);
  });

  it('drops what it cannot use, a repeat, and everything past the limit', () => {
    expect(
      popularSearchesOf({
        popular: [
          'junk',
          word(7),
          word(' '),
          category('Out', 'https://example.com/'),
          category('Out', '//example.com'),
          category('Script', 'javascript:alert(1)'),
          { kind: 'other', text: 'x' },
          word('lamb'),
          word('lamb'),
        ],
      }),
    ).toEqual([{ label: 'lamb', href: '/search?q=lamb' }]);
    const many = { popular: Array.from({ length: 20 }, (_, n) => word(`w${n}`)) };
    expect(popularSearchesOf(many)).toHaveLength(MAX_POPULAR_SEARCHES);
    for (const body of [null, 'x', {}, { popular: 'x' }])
      expect(popularSearchesOf(body)).toEqual([]);
  });

  it('reaches the shell on its own, and a failed read hides only the popular searches', () => {
    const settings = ok({ popular: [word('lamb')] });
    const alone = shellFrom({ tree: FAILED, menus: FAILED, searchSettings: settings });
    expect(alone.popularSearches).toEqual([{ label: 'lamb', href: '/search?q=lamb' }]);
    for (const searchSettings of [FAILED, ok('junk'), undefined]) {
      const shell = shellFrom({
        tree: ok(TREE),
        menus: ok(EMPTY_NAV),
        ...(searchSettings === undefined ? {} : { searchSettings }),
      });
      expect(shell.popularSearches).toEqual([]);
      expect(shell.categories).toHaveLength(2);
    }
  });
});

describe('shell content', () => {
  const approved = menus({ categories: [entry(BAKERY)] });

  it('uses the published Browse categories, keeps the delivery area and carries no sample sellers', () => {
    const shell = shellFrom({ tree: ok(TREE), menus: ok(approved) });
    expect(shell.categories.map((c) => c.code)).toEqual(['bakery']);
    expect(shell.sellers).toEqual([]);
    expect(shell.home).toEqual([]);
    expect(shell.delivery).toBe(SAMPLE_CONTENT.delivery);
  });

  it('uses the live tree when the Browse categories are automatic, never the sample categories', () => {
    const shell = shellFrom({ tree: ok(TREE), menus: ok(EMPTY_NAV) });
    expect(shell.categories.map((c) => c.code)).toEqual(['meat', 'bakery']);
    expect(shell.popularSearches).toEqual([]);
  });

  it('shows nothing, never the sample, for what the API gives nothing of', () => {
    const empty = shellFrom({ tree: ok({ categories: [] }), menus: ok(EMPTY_NAV) });
    expect(empty.categories).toEqual([]);
    expect(empty.popularSearches).toEqual([]);
    expect(empty.sellers).toEqual([]);
    const failed = shellFrom({ tree: FAILED, menus: FAILED });
    expect(failed.categories).toEqual([]);
    expect(failed.popularSearches).toEqual([]);
    expect(failed.sellers).toEqual([]);
    expect(failed.home).toEqual([]);
  });

  it('shows less when a read fails or the body is not what it should be', () => {
    expect(shellFrom({ tree: FAILED, menus: ok(approved) }).categories).toEqual([]);
    expect(shellFrom({ tree: ok('junk'), menus: ok(approved) }).categories).toEqual([]);
    // Without the menus the tree still serves the drawer.
    expect(shellFrom({ tree: ok(TREE), menus: FAILED }).categories).toHaveLength(2);
    expect(shellFrom({ tree: ok(TREE), menus: ok('junk') }).categories).toHaveLength(2);
  });

  it('reads its routes once each, is the sample with the API off and logs a fallback', async () => {
    const paths: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const read = (path: string): Promise<ApiRead<unknown>> => {
      paths.push(path);
      return Promise.resolve(path.startsWith('catalog/categories') ? ok(TREE) : FAILED);
    };
    const shell = await loadShellContent(read);
    expect(paths.sort()).toEqual([
      'catalog/categories',
      'notifications/support-contact',
      'settings/public/footer',
      'storefront/appearance',
      'storefront/footer',
      'storefront/menus',
      'storefront/search-settings',
    ]);
    expect(shell.categories.map((c) => c.code)).toEqual(['meat', 'bakery']);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ msg: 'storefront.shell-menus-unusable' }));
    log.mockClear();

    // Another language names the categories in it.
    paths.length = 0;
    await loadShellContent(read, 'fa-u-ca-gregory-nu-latn');
    expect(paths).toContain('catalog/categories?locale=fa');
    expect(paths).toContain('storefront/search-settings?language=fa');
    expect(paths).toContain('storefront/menus?language=fa');
    log.mockClear();

    const off = (): Promise<ApiRead<unknown>> => Promise.resolve({ kind: 'off' });
    expect(await loadShellContent(off)).toBe(SAMPLE_CONTENT);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
