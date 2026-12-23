import type { MenuTarget } from './link-targets';
import { productPath, siteLinkOf, siteNameOf, type SiteLinkFacts } from './site-links';

const ID = '3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11';
const facts: SiteLinkFacts = {
  publishedInfoPages: new Set(['help']),
  liveLandingPages: new Map([['ramadan', { path: '/l/ramadan-table', title: 'Ramadan table' }]]),
  categories: new Map(
    [
      { id: 'meat', slug: 'meat', inMenu: true },
      { id: 'empty', slug: 'empty', inMenu: false },
    ].map((row) => [row.id, { ...row, parentId: null, name: `Name ${row.id}`, imageUrl: null }]),
  ),
  products: new Map([[ID, { name: 'Lamb Shoulder', categoryId: 'meat', imageId: null }]]),
};

describe('productPath', () => {
  // The same examples as `apps/web/test/product-links.spec.ts`: the two rules must not part.
  it.each([
    ['Halal Lamb Shoulder, 1 kg', 'halal-lamb-shoulder-1-kg'],
    ['Crème brûlée à la façon de José', 'creme-brulee-a-la-facon-de-jose'],
    ['🔥 Hot sauce 🌶️ 250ml', 'hot-sauce-250ml'],
    ["Baker's Choice Men’s Lamb", 'bakers-choice-mens-lamb'],
    ['  Lamb --  &  Beef //  Mix  ', 'lamb-beef-mix'],
    [
      'Premium halal grass fed lamb shoulder bone in slow cook roast family pack extra',
      'premium-halal-grass-fed-lamb-shoulder-bone-in-slow-cook',
    ],
    ['a'.repeat(100), 'a'.repeat(60)],
    [`${'b'.repeat(59)} c`, 'b'.repeat(59)],
    ['../../etc/passwd', 'etc-passwd'],
  ])('%s', (name, slug) => {
    expect(productPath(ID, name)).toBe(`/p/${slug}-${ID}`);
  });

  it('is the id alone for a name with no Latin letter or digit', () => {
    expect(productPath(ID, 'گوشت گوسفندی')).toBe(`/p/${ID}`);
  });
});

describe('siteLinkOf', () => {
  const own = { newTab: false, external: false };
  it.each<[MenuTarget, object | null, string | null]>([
    [{ kind: 'site-page', key: 'offers' }, { href: '/offers', ...own }, 'Offers'],
    [{ kind: 'site-page', key: 'recipes' }, null, 'Recipes'],
    [{ kind: 'info-page', key: 'help' }, { href: '/help', ...own }, 'Help centre'],
    [{ kind: 'info-page', key: 'about' }, null, 'About Mondapac'],
    [
      { kind: 'landing-page', id: 'ramadan' },
      { href: '/l/ramadan-table', ...own },
      'Ramadan table',
    ],
    [{ kind: 'landing-page', id: 'secret' }, null, null],
    [{ kind: 'category', id: 'meat' }, { href: '/c/meat', ...own }, 'Name meat'],
    [{ kind: 'category', id: 'empty' }, null, 'Name empty'],
    [{ kind: 'product', id: ID }, { href: `/p/lamb-shoulder-${ID}`, ...own }, 'Lamb Shoulder'],
    [{ kind: 'product', id: 'gone' }, null, null],
    [
      { kind: 'path', path: '/search?q=lamb', newTab: true },
      { href: '/search?q=lamb', newTab: true, external: false },
      null,
    ],
    [
      { kind: 'external', url: 'https://example.com/a', newTab: false },
      { href: 'https://example.com/a', newTab: false, external: true },
      null,
    ],
  ])('%j', (target, link, name) => {
    expect(siteLinkOf(target, facts)).toEqual(link);
    expect(siteNameOf(target, facts)).toBe(name);
  });

  it('gives no address for what catalog could not answer', () => {
    const down = { ...facts, categories: null, products: null };
    expect(siteLinkOf({ kind: 'category', id: 'meat' }, down)).toBeNull();
    expect(siteLinkOf({ kind: 'product', id: ID }, down)).toBeNull();
  });
});
