import type { SiteCategory, SiteLinkFacts, SiteProduct } from './site-links';
import {
  DEFAULT_SITE_MENUS,
  type BrowseMenuDocument,
  type LeftMenuDocument,
  type SiteMenuLink,
} from './site-menu';
import {
  publicBrowseMenuOf,
  publicLeftMenuOf,
  siteMenuTextPrefix,
  siteMenuTextsOf,
  type PublicSiteMenuSources,
} from './site-menu-public';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const MEAT = uuid(0xc1);
const LAMB = uuid(0xc2);
const HIDDEN = uuid(0xc4);
const DATES = uuid(0x91);
const PAUSED = uuid(0x92);
const LANDING = uuid(0x51);
const DRAFT_PAGE = uuid(0x52);

const category = (id: string, slug: string, more: Partial<SiteCategory> = {}): SiteCategory => ({
  id,
  slug,
  name: `Name ${slug}`,
  parentId: null,
  inMenu: true,
  imageUrl: null,
  ...more,
});

const facts: SiteLinkFacts = {
  publishedInfoPages: new Set(['help']),
  liveLandingPages: new Map([[LANDING, { path: '/l/ramadan', title: 'Ramadan' }]]),
  categories: new Map(
    [
      category(MEAT, 'meat'),
      category(LAMB, 'lamb', { parentId: MEAT }),
      category(HIDDEN, 'hidden', { inMenu: false }),
    ].map((row) => [row.id, row]),
  ),
  products: new Map<string, SiteProduct>([
    [DATES, { name: 'Ajwa Dates', categoryId: null, imageId: null }],
  ]),
};
const sources: PublicSiteMenuSources = { facts, translated: null };

const link = (
  id: string,
  target: SiteMenuLink['target'],
  label: string | null = null,
  more: Partial<SiteMenuLink> = {},
): SiteMenuLink => ({ id, label, icon: null, target, shown: true, ...more });
const page = (key: string) => ({ kind: 'site-page' as const, key });
const left = (items: SiteMenuLink[], showMoreAfter: number | null = null): LeftMenuDocument => ({
  items,
  showMoreAfter,
});

describe('the public left menu', () => {
  it('answers only shown, live links, each with its final address and name', () => {
    const menu = publicLeftMenuOf(
      left([
        link('home', page('home'), null, { icon: 'home' }),
        link('gifts', page('gift-cards')),
        link('meat', { kind: 'category', id: MEAT }),
        link('hidden', { kind: 'category', id: HIDDEN }),
        link('dates', { kind: 'product', id: DATES }),
        link('paused', { kind: 'product', id: PAUSED }),
        link('ramadan', { kind: 'landing-page', id: LANDING }, 'Ramadan deals'),
        link('draft', { kind: 'landing-page', id: DRAFT_PAGE }),
        link('help', { kind: 'info-page', key: 'help' }),
        link('off', page('offers'), null, { shown: false }),
        link('typed', { kind: 'path', path: '/recipes', newTab: false }, 'Recipes'),
        link('out', { kind: 'external', url: 'https://example.org/x', newTab: true }, 'Partner'),
        link('sell', page('become-seller')),
      ]),
      sources,
    );
    expect(menu.links).toEqual([
      {
        id: 'home',
        label: 'Home',
        icon: 'home',
        ownName: true,
        href: '/',
        newTab: false,
        external: false,
      },
      {
        id: 'meat',
        label: 'Name meat',
        icon: null,
        ownName: true,
        href: '/c/meat',
        newTab: false,
        external: false,
      },
      {
        id: 'dates',
        label: 'Ajwa Dates',
        icon: null,
        ownName: true,
        href: `/p/ajwa-dates-${DATES}`,
        newTab: false,
        external: false,
      },
      {
        id: 'ramadan',
        label: 'Ramadan deals',
        icon: null,
        ownName: false,
        href: '/l/ramadan',
        newTab: false,
        external: false,
      },
      {
        id: 'help',
        label: 'Help centre',
        icon: null,
        ownName: true,
        href: '/help',
        newTab: false,
        external: false,
      },
      {
        id: 'out',
        label: 'Partner',
        icon: null,
        ownName: false,
        href: 'https://example.org/x',
        newTab: true,
        external: true,
      },
      // The site's own name of the page, which it shows in the buyer's language.
      {
        id: 'sell',
        label: 'Sell with us',
        icon: null,
        ownName: true,
        href: '/sell',
        newTab: false,
        external: false,
      },
    ]);
    expect(menu.showMoreAfter).toBeNull();
  });

  it('hides every category and product link when catalog could not answer, never guesses', () => {
    const menu = publicLeftMenuOf(
      left([
        link('meat', { kind: 'category', id: MEAT }),
        link('dates', { kind: 'product', id: DATES }),
      ]),
      { facts: { ...facts, categories: null, products: null }, translated: null },
    );
    expect(menu.links).toEqual([]);
  });

  it('counts the "Show more" line in live links, and drops a line with nothing above or below', () => {
    const items = [
      link('home', page('home')),
      link('gifts', page('gift-cards')),
      link('offers', page('offers')),
      link('sellers', page('sellers')),
    ];
    // The dead link above the line does not count.
    expect(publicLeftMenuOf(left(items, 3), sources).showMoreAfter).toBe(2);
    expect(publicLeftMenuOf(left(items, 4), sources).showMoreAfter).toBeNull();
    expect(publicLeftMenuOf(left(items, 0), sources).showMoreAfter).toBeNull();
    // Nothing live above the line: every link without the button.
    expect(
      publicLeftMenuOf(left([link('gifts', page('gift-cards')), ...items.slice(2)], 1), sources),
    ).toMatchObject({ showMoreAfter: null, links: [{ id: 'offers' }, { id: 'sellers' }] });
  });

  it('answers the reviewed translation of an admin label, never of a page name', () => {
    const translated = {
      [`${siteMenuTextPrefix('left')}ramadan.label`]: 'پیشنهادهای رمضان',
      [`${siteMenuTextPrefix('left')}home.label`]: 'خانه',
      // Markup is never answered: the English stays.
      [`${siteMenuTextPrefix('left')}typed.label`]: '<b>x</b>',
    };
    const menu = publicLeftMenuOf(
      left([
        link('home', page('home')),
        link('ramadan', { kind: 'landing-page', id: LANDING }, 'Ramadan deals'),
        link('typed', { kind: 'path', path: '/brands', newTab: false }, 'Brands'),
      ]),
      { facts, translated },
    );
    expect(menu.links.map(({ label, ownName }) => [label, ownName])).toEqual([
      ['Home', true],
      ['پیشنهادهای رمضان', false],
      ['Brands', false],
    ]);
  });

  it('answers the usual links of the default menu', () => {
    expect(publicLeftMenuOf(DEFAULT_SITE_MENUS.left, sources).links.map((l) => l.href)).toEqual([
      '/',
      '/offers',
      '/sellers',
      '/sell',
    ]);
  });
});

describe('the public Browse menu', () => {
  const browse = (
    items: BrowseMenuDocument['categories']['items'],
    automatic = false,
  ): BrowseMenuDocument => ({
    shortcuts: DEFAULT_SITE_MENUS.browse.shortcuts,
    categories: { automatic, items },
  });
  const cat = (id: string, categoryId: string, label: string | null = null, shown = true) => ({
    id,
    categoryId,
    label,
    shown,
  });

  it('keeps the live shortcuts only: the three that lead to pages not built yet stay hidden', () => {
    expect(publicBrowseMenuOf(DEFAULT_SITE_MENUS.browse, sources)).toEqual({
      shortcuts: [
        {
          id: 'offers',
          label: 'Special prices',
          icon: 'tag',
          ownName: false,
          href: '/offers',
          newTab: false,
          external: false,
        },
      ],
      categories: { automatic: true, items: [] },
    });
  });

  it('answers the chosen live categories in the admin order, with their own address', () => {
    const menu = publicBrowseMenuOf(
      browse([
        cat('lamb', LAMB, 'Lamb cuts'),
        cat('hidden', HIDDEN),
        cat('off', MEAT, null, false),
        cat('meat', MEAT),
      ]),
      {
        facts,
        translated: { [`${siteMenuTextPrefix('browse')}lamb.label`]: 'گوشت بره' },
      },
    );
    expect(menu.categories).toEqual({
      automatic: false,
      items: [
        { id: 'lamb', categoryId: LAMB, label: 'گوشت بره', href: '/c/lamb' },
        { id: 'meat', categoryId: MEAT, label: null, href: '/c/meat' },
      ],
    });
  });

  it('falls back to every top category when none of the chosen ones is live, or when automatic', () => {
    expect(publicBrowseMenuOf(browse([cat('hidden', HIDDEN)]), sources).categories).toEqual({
      automatic: true,
      items: [],
    });
    expect(publicBrowseMenuOf(browse([cat('meat', MEAT)], true), sources).categories).toEqual({
      automatic: true,
      items: [],
    });
    expect(
      publicBrowseMenuOf(browse([cat('meat', MEAT)]), {
        facts: { ...facts, categories: null },
        translated: null,
      }).categories,
    ).toEqual({ automatic: true, items: [] });
  });
});

describe('the texts of the site menus', () => {
  it('sends the labels an admin wrote, hidden entries too, and nothing for a page name', () => {
    expect(
      siteMenuTextsOf(
        'left',
        left([
          link('home', page('home')),
          link('ramadan', { kind: 'landing-page', id: LANDING }, "Ramadan {deals}'s", {
            shown: false,
          }),
        ]),
      ),
    ).toEqual([{ key: 'page.sm-left.ramadan.label', english: "Ramadan '{'deals'}'''s" }]);
    expect(
      siteMenuTextsOf('browse', {
        shortcuts: DEFAULT_SITE_MENUS.browse.shortcuts,
        categories: {
          automatic: false,
          items: [
            { id: 'lamb', categoryId: LAMB, label: 'Lamb cuts', shown: true },
            { id: 'meat', categoryId: MEAT, label: null, shown: true },
          ],
        },
      }),
    ).toEqual([
      { key: 'page.sm-browse.offers.label', english: 'Special prices' },
      { key: 'page.sm-browse.lamb.label', english: 'Lamb cuts' },
    ]);
  });
});
