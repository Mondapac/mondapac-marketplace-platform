import type { Problems } from './fields';
import {
  MENU_ASSIGNABLE_PAGES,
  MENU_PAGE_LIMITS,
  menuOfPage,
  menuPageRef,
  menuPageTargets,
  parseMenuPageChanges,
  type MenuPage,
  type MenuPageAssignment,
} from './mega-menu-pages';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const FOOD = uuid(1);
const MEAT = uuid(2);
const LAMB = uuid(3);
const STORE = uuid(4);

const given = (
  ref: string,
  menuId: string | null,
  include: { sub?: boolean; products?: boolean } = {},
): MenuPageAssignment => {
  const split = ref.indexOf(':');
  return {
    target: { kind: ref.slice(0, split) as never, key: ref.slice(split + 1) },
    menuId,
    includeSubcategories: include.sub ?? false,
    includeProducts: include.products ?? false,
  };
};
const show = (page: MenuPage, ...rows: MenuPageAssignment[]) => menuOfPage(page, 'default', rows);

const lambPage: MenuPage = { kind: 'category', categoryIds: [LAMB, MEAT, FOOD] };
const chop: MenuPage = { kind: 'product', categoryIds: [LAMB, MEAT, FOOD] };

describe('the menu of a page', () => {
  it('is the default menu until something covers the page', () => {
    for (const page of [
      { kind: 'site-page', key: 'home' },
      { kind: 'landing-page', id: uuid(9) },
      lambPage,
      chop,
      { kind: 'other' },
    ] as MenuPage[]) {
      expect(show(page, given('site-page:offers', 'x'), given('group:all-brands', 'x'))).toBe(
        'default',
      );
    }
    expect(menuOfPage({ kind: 'other' }, null, [])).toBeNull();
  });

  it('is the page’s own choice before its group, and "none" is a choice', () => {
    const store: MenuPage = { kind: 'seller', id: STORE };
    const all = given('group:all-sellers', 'group');
    expect(show(store, all, given(`seller:${STORE}`, 'own'))).toBe('own');
    expect(show(store, all, given(`seller:${STORE}`, null))).toBeNull();
    expect(show({ kind: 'seller', id: uuid(5) }, all)).toBe('group');
    expect(show({ kind: 'brand', id: STORE }, all, given(`seller:${STORE}`, 'own'))).toBe(
      'default',
    );
    expect(show({ kind: 'landing-page', id: uuid(9) }, given('group:all-landing-pages', 'l'))).toBe(
      'l',
    );
  });

  it('takes the help group for the pages under /help only', () => {
    const help = given('group:all-help-pages', 'help');
    expect(show({ kind: 'info-page', key: 'help' }, help)).toBe('help');
    expect(show({ kind: 'info-page', key: 'help-returns' }, help)).toBe('help');
    expect(show({ kind: 'info-page', key: 'terms' }, help)).toBe('default');
  });

  it('takes the nearest category above that includes its subcategories', () => {
    const food = given(`category:${FOOD}`, 'food', { sub: true });
    const meat = given(`category:${MEAT}`, 'meat', { sub: true });
    expect(show(lambPage, food, meat)).toBe('meat');
    expect(show(lambPage, food, meat, given(`category:${LAMB}`, 'lamb'))).toBe('lamb');
    // Without its subcategories the nearer one is for its own page only.
    expect(show(lambPage, food, given(`category:${MEAT}`, 'meat'))).toBe('food');
    expect(show({ kind: 'category', categoryIds: [MEAT, FOOD] }, food, meat)).toBe('meat');
    // A nearer "none" stops a category further up.
    expect(show(lambPage, food, given(`category:${MEAT}`, null, { sub: true }))).toBeNull();
  });

  it('takes a category for a product only when it includes products, before "all products"', () => {
    const all = given('group:all-products', 'all');
    const meat = (include: object) => given(`category:${MEAT}`, 'meat', include);
    expect(show(chop, all)).toBe('all');
    expect(show(chop, all, meat({ sub: true, products: true }))).toBe('meat');
    expect(show(chop, all, meat({ sub: true }))).toBe('all');
    // Its products, but not those of the categories below it.
    expect(show(chop, all, meat({ products: true }))).toBe('all');
    expect(show(chop, all, given(`category:${LAMB}`, 'lamb', { products: true }))).toBe('lamb');
    // The lamb category's own page choice says nothing about its products.
    expect(show(chop, given(`category:${LAMB}`, 'lamb'), meat({ sub: true, products: true }))).toBe(
      'meat',
    );
    expect(show(lambPage, all)).toBe('default');
  });

  it('is never a menu at checkout', () => {
    expect(show({ kind: 'checkout' })).toBeNull();
    expect(menuPageTargets({ kind: 'checkout' })).toEqual([]);
  });

  it('names the few targets that decide a page, the strongest first', () => {
    expect(menuPageTargets(chop).map(menuPageRef)).toEqual([
      `category:${LAMB}`,
      `category:${MEAT}`,
      `category:${FOOD}`,
      'group:all-products',
    ]);
  });
});

describe('the pages a menu may be given to', () => {
  it('has one choice for the account and none for checkout', () => {
    const paths = MENU_ASSIGNABLE_PAGES.map((page) => page.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.filter((path) => path.startsWith('/account'))).toEqual(['/account']);
    expect(paths).toEqual(expect.arrayContaining(['/', '/offers', '/search', '/cart', '/help']));
    expect(paths.some((path) => path.startsWith('/checkout'))).toBe(false);
  });

  const parse = (value: unknown) => {
    const problems: Problems = [];
    return { value: parseMenuPageChanges(problems, 'changes', value), problems };
  };

  it('reads a choice, "none" and the default', () => {
    const answer = parse([
      { target: `category:${MEAT}`, choice: { menuId: uuid(8), includeSubcategories: true } },
      { target: 'site-page:cart', choice: { menuId: null } },
      { target: 'group:all-products', choice: null },
    ]);
    expect(answer.problems).toEqual([]);
    expect(answer.value).toEqual([
      {
        target: { kind: 'category', key: MEAT },
        choice: { menuId: uuid(8), includeSubcategories: true, includeProducts: false },
      },
      {
        target: { kind: 'site-page', key: 'cart' },
        choice: { menuId: null, includeSubcategories: false, includeProducts: false },
      },
      { target: { kind: 'group', key: 'all-products' }, choice: null },
    ]);
  });

  it.each([
    [[], 'changes', 'count'],
    [Array(MENU_PAGE_LIMITS.changes + 1).fill(null), 'changes', 'count'],
    [[{ target: 'cart', choice: null }], 'changes[0].target', 'enum'],
    [[{ target: 'site-page:checkout', choice: null }], 'changes[0].target', 'enum'],
    [[{ target: 'site-page:saved-lists', choice: null }], 'changes[0].target', 'enum'],
    [[{ target: 'category:meat', choice: null }], 'changes[0].target', 'format'],
    [[{ target: 'site-page:cart' }], 'changes[0].choice', 'required'],
    [[{ target: 'site-page:cart', choice: {} }], 'changes[0].choice.menuId', 'required'],
    [
      [{ target: 'site-page:cart', choice: { menuId: null, includeProducts: true } }],
      'changes[0].choice.includeProducts',
      'not-allowed',
    ],
    [
      [{ target: 'site-page:cart', choice: { menuId: null, x: 1 } }],
      'changes[0].choice.x',
      'unknown-field',
    ],
    [
      [
        { target: 'site-page:cart', choice: null },
        { target: 'site-page:cart', choice: null },
      ],
      'changes[1].target',
      'duplicate',
    ],
  ])('refuses %j', (value, path, code) => {
    const answer = parse(value);
    expect(answer.value).toBeNull();
    expect(answer.problems).toEqual([{ path, code }]);
  });
});
