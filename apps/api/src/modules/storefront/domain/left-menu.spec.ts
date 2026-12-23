import { knownPathStatus } from './footer';
import { leftMenuHref, leftMenuNeeds, leftMenuTarget, type LeftMenuFacts } from './left-menu';
import type { MenuCategory } from './link-targets';
import type { ServedSlot } from './placements';

const CATEGORY = '01990000-0000-7000-8000-0000000000c1';
const PAGE = '01990000-0000-7000-8000-0000000000a1';
const row: MenuCategory = {
  id: CATEGORY,
  parentId: null,
  slug: 'meat',
  name: 'Meat',
  inMenu: true,
};
const facts = (over: Partial<LeftMenuFacts> = {}): LeftMenuFacts => ({
  publishedInfoPages: new Set(['about']),
  landingSlugs: new Map([[PAGE, 'eid']]),
  categories: new Map([[CATEGORY, row]]),
  ...over,
});
const href = (target: Parameters<typeof leftMenuTarget>[0], over: Partial<LeftMenuFacts> = {}) => {
  const to = leftMenuTarget(target);
  return to === null ? null : leftMenuHref(to, facts(over));
};

describe('where a left menu entry goes', () => {
  it.each([
    ['home', '/'],
    ['offers', '/offers'],
    ['sellers', '/sellers'],
    ['about', '/about'],
    ['search', '/search'],
    ['cart', '/cart'],
    ['account', '/account'],
    // Not built yet, not published, or no address of its own.
    ['express', null],
    ['terms', null],
    ['category', null],
    ['product', null],
    ['seller', null],
    ['order-confirmation', null],
    ['navigation', null],
    ['no-such-page', null],
  ])('site page %s opens %s', (key, path) => {
    expect(href({ kind: 'system-page', key })).toBe(path);
  });

  it('follows the page a typed path names, and takes any other path as it is', () => {
    const path = (value: string) => href({ kind: 'path', path: value });
    expect(path('/sell')).toBe('/sell');
    expect(path('/search?q=lamb')).toBe('/search?q=lamb');
    expect(path('/recipes')).toBeNull();
    expect(path('/recipes/')).toBeNull();
    expect(path('/recipes?from=menu')).toBeNull();
    expect(path('/about')).toBe('/about');
    expect(path('/privacy')).toBeNull();
  });

  it('hides a category that is hidden, empty, gone or unanswered', () => {
    const target = { kind: 'category', id: CATEGORY } as const;
    expect(href(target)).toBe('/c/meat');
    expect(
      href(target, { categories: new Map([[CATEGORY, { ...row, inMenu: false }]]) }),
    ).toBeNull();
    expect(href(target, { categories: new Map() })).toBeNull();
    expect(href(target, { categories: null })).toBeNull();
  });

  it('opens a landing page only while buyers can', () => {
    const target = { kind: 'page', id: PAGE } as const;
    expect(href(target)).toBe('/l/eid');
    expect(href(target, { landingSlugs: new Map() })).toBeNull();
  });
});

it('asks only for what the menu names', () => {
  const slots = (targets: object[]): ServedSlot[] => [
    {
      key: 'rail',
      kind: 'modules',
      width: 'column',
      modules: targets.map((target, n) => ({
        id: `m${n}`,
        module: 'nav-link',
        config: { label: 'x', target },
      })),
    },
  ];
  expect(leftMenuNeeds(slots([{ kind: 'system-page', key: 'offers' }]))).toEqual({
    infoPages: [],
    landingPages: [],
    categories: false,
  });
  const all = leftMenuNeeds(
    slots([
      { kind: 'category', id: CATEGORY },
      { kind: 'page', id: PAGE },
      { kind: 'page', id: PAGE },
      { kind: 'path', path: '/about' },
    ]),
  );
  expect(all).toMatchObject({ landingPages: [PAGE], categories: true });
  expect(all.infoPages).toContain('about');
});

it('reads a known path the way the site opens it', () => {
  const status = (path: string) => knownPathStatus(path, new Set());
  expect(status('/')).toBe('live');
  expect(status('/express/')).toBe('page-not-live');
  expect(status('/express#top')).toBe('page-not-live');
  expect(status('/expressly')).toBe('live');
});
