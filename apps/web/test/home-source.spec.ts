import { describe, expect, it } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import {
  cardOf,
  cardSealsOf,
  homeFrom,
  loadHome,
  moneyOf,
  safeHref,
  searchCardOf,
  storesOf,
} from '../src/storefront/home-source.ts';
import { SAMPLE_CONTENT } from '../src/storefront/sample-home.ts';
import type { HomeSection } from '../src/storefront/types.ts';

const MEAT = '0b5e1c3a-0000-4000-8000-000000000001';
const BAKERY = '0b5e1c3a-0000-4000-8000-000000000002';
const LAMB = '0b5e1c3a-0000-4000-8000-000000000003';

/** The default home layout (template system.home, never published) plus one banner. */
const PAGE = {
  kind: 'page',
  page: {
    key: 'home',
    versionNo: 3,
    slots: [
      {
        key: 'top',
        kind: 'modules',
        modules: [
          {
            id: 'b1',
            module: 'banner',
            config: {
              title: 'Ramadan specials',
              subtitle: 'Dates, lamb and sweets',
              image: { ref: 'fruits', alt: 'Fruit' },
              href: '/offers',
              ctaLabel: 'Shop now',
            },
          },
        ],
      },
      {
        key: 'categories',
        kind: 'modules',
        modules: [{ id: 'c1', module: 'category-circles', config: {} }],
      },
      {
        key: 'main',
        kind: 'modules',
        modules: [
          {
            id: 's1',
            module: 'product-shelf',
            config: { source: { kind: 'bestsellers' }, limit: 12 },
          },
          {
            id: 's2',
            module: 'product-shelf',
            config: { source: { kind: 'specials' }, limit: 12 },
          },
          { id: 'n1', module: 'sellers-near-you', config: { limit: 8 } },
        ],
      },
      {
        key: 'end',
        kind: 'modules',
        modules: [{ id: 'i1', module: 'info-strip', config: { items: [{ icon: 'tax' }] } }],
      },
    ],
  },
};

const TREE = {
  locale: 'en-AU',
  categories: [
    { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', depth: 0, position: 0 },
    { id: 'kid', parentId: MEAT, slug: 'lamb', name: 'Lamb', depth: 1, position: 0 },
    { id: BAKERY, parentId: null, slug: 'bakery', name: 'Bakery', depth: 0, position: 1 },
  ],
};

const SPECIAL = {
  offerId: 'o1',
  productId: LAMB,
  sellerId: 'seller-1',
  name: 'Lamb shoulder, 1 kg',
  shortText: null,
  categoryIds: [MEAT],
  variantId: 'v1',
  price: { amount: '2290', currency: 'AUD' },
  regularPrice: { amount: '2490', currency: 'AUD' },
  taxInclusive: true,
  specialEndsAt: '2026-10-30T00:00:00Z',
};

/** A best seller as the API sends it before a price is known (older answers): text only. */
const BESTSELLER = { ...SPECIAL, offerId: 'o2', price: undefined, regularPrice: undefined };

type Answers = Readonly<Record<string, unknown>>;

/** A fake `apiGet`: an object answers ok, a number or an absent path fails, OFF is off. */
const OFF = Symbol('off');
let calls: string[] = [];
let read: (path: string) => Promise<ApiRead<unknown>> = () => Promise.resolve({ kind: 'off' });

function serve(answers: Answers) {
  calls = [];
  read = (path) => {
    calls.push(path);
    const answer = answers[path.split('?')[0]!];
    if (answer === OFF) return Promise.resolve({ kind: 'off' });
    if (answer === undefined || typeof answer === 'number') {
      return Promise.resolve({ kind: 'failed' });
    }
    return Promise.resolve({ kind: 'ok', body: answer });
  };
  return calls;
}

const loadWith = () => loadHome(read);

const REAL: Answers = {
  'storefront/pages/home': PAGE,
  'catalog/categories': TREE,
  'search/bestsellers': { items: [BESTSELLER] },
  'search/specials': { items: [SPECIAL, { ...SPECIAL, offerId: 'o3' }] },
  // No store yet: an empty list leaves the sellers section out (a failed one would not).
  'sellers/stores': { items: [] },
};

const shelf = (sections: readonly HomeSection[], title: string) =>
  sections.find((s) => s.kind === 'products' && s.title === title);

describe('home source: configuration', () => {
  it('answers the sample home and reads no shelf while API_BASE_URL is empty', async () => {
    serve({ 'storefront/pages/home': OFF, 'catalog/categories': OFF, 'storefront/slides': OFF });
    const result = await loadWith();
    expect(calls.sort()).toEqual([
      'catalog/categories',
      'storefront/pages/home',
      'storefront/slides?position=home.hero',
    ]);
    expect(result.sections).toBe(SAMPLE_CONTENT.home);
  });
});

describe('home source: language (page editor PR 5.1)', () => {
  it('asks for the Reviewed texts of the page in another language, and not in the default one', async () => {
    serve(REAL);
    await loadHome(read, undefined, undefined, undefined, 'fa');
    expect(calls).toContain('storefront/pages/home?language=fa');
    serve(REAL);
    await loadHome(read, undefined, undefined, undefined, 'en');
    expect(calls).toContain('storefront/pages/home');
    serve(REAL);
    await loadHome(read, undefined, undefined, undefined, 'FA!');
    expect(calls).toContain('storefront/pages/home');
  });
});

describe('home source: real data', () => {
  it('builds the home from the published layout, the category tree and the specials', async () => {
    serve(REAL);
    const home = await loadWith();

    expect(calls.sort()).toEqual([
      'catalog/categories',
      'search/bestsellers?limit=12',
      'search/specials?limit=12',
      'sellers/stores?pageSize=8',
      'storefront/pages/home',
      'storefront/slides?position=home.hero',
    ]);

    // The layout's first banner is the hero's stand-in while the library holds no live slide.
    // The benefits strip at the end is drawn too (page editor phase 0).
    expect(home.sections.map((s) => s.kind)).toEqual([
      'hero',
      'categories',
      'products',
      'products',
      'strip',
    ]);
    expect(home.sections[0]).toEqual({
      kind: 'hero',
      set: {
        position: 'home.hero',
        autoplay: false,
        slides: [
          {
            id: 'b1',
            title: 'Ramadan specials',
            body: 'Dates, lamb and sweets',
            ctaLabel: 'Shop now',
            href: '/offers',
            image: { src: '/placeholders/fruits.jpg', alt: 'Fruit', decorative: false },
            placement: 'start',
            tone: 'dark',
            sponsored: false,
          },
        ],
      },
    });
    expect(home.categories).toEqual([
      {
        id: MEAT,
        code: 'meat',
        name: 'Meat',
        shortName: 'Meat',
        children: [{ code: 'lamb', name: 'Lamb' }],
      },
      { id: BAKERY, code: 'bakery', name: 'Bakery', shortName: 'Bakery', children: [] },
    ]);
    // Two offers of one product make one card; the price and the regular price keep the currency.
    expect(shelf(home.sections, 'Special prices this week')).toEqual({
      kind: 'products',
      title: 'Special prices this week',
      href: '/offers',
      products: [
        {
          id: LAMB,
          name: 'Lamb shoulder, 1 kg',
          sellerName: '',
          category: 'meat',
          price: { amount: 2290, currency: 'AUD' },
          wasPrice: { amount: 2490, currency: 'AUD' },
          onSpecial: true,
          certifications: [],
        },
      ],
    });
    // Best sellers have no price in the API yet: the card shows the name only, nothing to add.
    expect(shelf(home.sections, 'Best sellers')).toEqual({
      kind: 'products',
      title: 'Best sellers',
      href: '/best-sellers',
      products: [
        {
          id: LAMB,
          name: 'Lamb shoulder, 1 kg',
          sellerName: '',
          category: 'meat',
          certifications: [],
        },
      ],
    });
    // The store list failed (no answer here): no sellers section, never sample stores.
    expect(home.sellers).toEqual([]);
  });

  it('uses the shelf titles and the categories the layout chose', async () => {
    const page = structuredClone(PAGE);
    page.page.slots[1]!.modules[0]!.config = { categoryIds: [BAKERY] };
    page.page.slots[2]!.modules[1]!.config = {
      title: 'Eid deals',
      source: { kind: 'specials' },
      limit: 4,
    };
    serve({ ...REAL, 'storefront/pages/home': page });
    const home = await loadWith();
    expect(calls).toContain('search/specials?limit=4');
    expect(home.categories.map((c) => c.code)).toEqual(['bakery']);
    expect(shelf(home.sections, 'Eid deals')).toBeDefined();
  });

  it('leaves out a shelf the API leaves empty, never filling it with sample products', async () => {
    serve({ ...REAL, 'search/bestsellers': { items: [] } });
    const home = await loadWith();
    expect(shelf(home.sections, 'Best sellers')).toBeUndefined();
    const specials = shelf(home.sections, 'Special prices this week');
    expect(specials?.kind === 'products' && specials.products.map((p) => p.id)).toEqual([LAMB]);
    // Sample stores never stand beside real products.
    expect(home.sections.map((s) => s.kind)).not.toContain('sellers');
  });
});

describe('home source: empty data', () => {
  const EMPTY: Answers = {
    'storefront/pages/home': PAGE,
    'catalog/categories': { locale: 'en-AU', categories: [] },
    'search/bestsellers': { items: [] },
    'search/specials': { items: [] },
    'sellers/stores': { items: [] },
  };

  it('leaves out every empty section, with no sample categories or shelves', async () => {
    serve(EMPTY);
    const home = await loadWith();
    expect(home.sections.map((s) => s.kind)).toEqual(['hero', 'strip']);
    expect(home.categories).toEqual([]);
  });

  it('answers an empty home, not the sample, when the layout holds nothing it can show', async () => {
    serve({ ...EMPTY, 'storefront/pages/home': { kind: 'page', page: { slots: [] } } });
    expect(await loadWith()).toEqual({ sections: [], categories: [], sellers: [] });
  });
});

describe('home source: API error', () => {
  it('answers one "didn\'t load" section, not the sample, when the layout read fails', async () => {
    serve({ ...REAL, 'storefront/pages/home': 503 });
    expect(await loadWith()).toEqual({
      sections: [{ kind: 'failed' }],
      categories: [],
      sellers: [],
    });
  });

  it('answers an empty home when no layout is published (storefront.page-not-found)', () => {
    const home = homeFrom({
      page: { kind: 'failed', status: 404, code: 'storefront.page-not-found' },
      tree: { kind: 'ok', body: TREE },
      shelves: new Map(),
    });
    expect(home).toEqual({ sections: [], categories: [], sellers: [] });
  });

  it('keeps the page and marks each section whose read failed', async () => {
    serve({ ...REAL, 'catalog/categories': 503, 'search/specials': 500, 'sellers/stores': 503 });
    const result = await loadWith();
    // The categories, specials and stores show "didn't load" in place; the best sellers still show.
    expect(
      result.sections.map((s) => [
        s.kind,
        s.kind === 'products' || s.kind === 'failed' ? (s.title ?? '') : '',
      ]),
    ).toEqual([
      ['hero', ''],
      ['failed', ''],
      ['products', 'Best sellers'],
      ['failed', 'Special prices this week'],
      ['failed', 'Sellers near you'],
      ['strip', ''],
    ]);
    expect(result.sections.find((s) => s.kind === 'failed' && s.title !== undefined)).toEqual({
      kind: 'failed',
      title: 'Special prices this week',
      href: '/offers',
    });
  });

  it('leaves out a section whose read answered nothing, never marking it failed', async () => {
    serve({ ...REAL, 'search/specials': { items: [] } });
    const kinds = (await loadWith()).sections.map((s) => s.kind);
    expect(kinds).not.toContain('failed');
  });

  it('treats an answer that is not a page as no layout', async () => {
    serve({ ...REAL, 'storefront/pages/home': { kind: 'redirect', to: '/x' } });
    expect((await loadWith()).sections).toEqual([]);
  });
});

describe('home source: checks on each answer', () => {
  it('keeps only site paths and https links', () => {
    expect(safeHref('/offers')).toBe('/offers');
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHref('//evil.test')).toBeUndefined();
    expect(safeHref('/\\evil.test')).toBeUndefined();
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    // A browser drops tabs and line breaks from a URL: `/<tab>/host` would become `//host`.
    expect(safeHref('/\t/evil.test')).toBeUndefined();
    expect(safeHref('/\n/evil.test')).toBeUndefined();
    expect(safeHref('/ /evil.test')).toBeUndefined();
    expect(safeHref('/c/meat?x=1')).toBe('/c/meat?x=1');
    expect(safeHref('http://example.com')).toBeUndefined();
  });

  it('needs a currency and whole minor units for a price', () => {
    expect(moneyOf({ amount: '1299', currency: 'NZD' })).toEqual({ amount: 1299, currency: 'NZD' });
    expect(moneyOf({ amount: '12.99', currency: 'AUD' })).toBeUndefined();
    expect(moneyOf({ amount: '1299' })).toBeUndefined();
    expect(moneyOf({ amount: '1299', currency: 'aud' })).toBeUndefined();
  });

  it('shows the special without a struck-through price when the API sends regularPrice null', () => {
    // The API sends the regular price only when the Market's was-price rule allows it (AU: 28 of
    // the last 90 days); null means the special is shown on its own.
    const card = cardOf({ ...SPECIAL, regularPrice: null }, new Map([[MEAT, 'meat']]));
    expect(card?.price).toEqual({ amount: 2290, currency: 'AUD' });
    expect(card?.wasPrice).toBeUndefined();
    expect(card?.onSpecial).toBe(true);
    // A best seller (no special end) is never marked on special.
    expect(cardOf(BESTSELLER, new Map([[MEAT, 'meat']]))?.onSpecial).toBeUndefined();
  });

  it('gives a best seller its lowest price, "From" when units differ, and the unit to cart', () => {
    const slugs = new Map([[MEAT, 'meat']]);
    const OFFER = '0b5e1c3a-0000-4000-8000-0000000000a1';
    const VARIANT = '0b5e1c3a-0000-4000-8000-0000000000d1';
    const priced = {
      ...BESTSELLER,
      offerId: OFFER,
      price: { amount: '2290', currency: 'AUD' },
      priceFrom: false,
      cartVariantId: VARIANT,
    };
    const one = cardOf(priced, slugs);
    expect(one?.price).toEqual({ amount: 2290, currency: 'AUD' });
    expect(one?.priceFrom).toBeUndefined();
    expect(one?.unit).toEqual({ offerId: OFFER, variantId: VARIANT });
    const many = cardOf({ ...priced, priceFrom: true, cartVariantId: null }, slugs);
    expect(many?.priceFrom).toBe(true);
    expect(many?.unit).toBeUndefined();
  });

  it('keeps the seller of the Offer the card shows, so its link opens that Offer', () => {
    const seller = '0199AAAA-0000-7000-8000-00000000000A';
    const slugs = new Map([[MEAT, 'meat']]);
    expect(cardOf({ ...BESTSELLER, sellerId: seller }, slugs)?.sellerId).toBe(seller.toLowerCase());
    expect(searchCardOf({ ...BESTSELLER, sellerId: seller }, slugs, null)?.sellerId).toBe(
      seller.toLowerCase(),
    );
    // Only a seller id (a UUID) is carried into a link.
    expect(cardOf(BESTSELLER, slugs)).not.toHaveProperty('sellerId');
    expect(cardOf({ ...BESTSELLER, sellerId: '../x' }, slugs)).not.toHaveProperty('sellerId');
  });

  it('carries the seller name, the seals and "Only N left" the item sends', () => {
    const slugs = new Map([[MEAT, 'meat']]);
    const card = cardOf(
      {
        ...BESTSELLER,
        sellerName: 'Kedron Farms',
        onlyLeft: 3,
        badges: [
          { typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal' },
          { typeCode: 'vegan', typeName: 'Vegan', artworkKey: 'vegan' },
        ],
      },
      slugs,
    );
    expect(card?.sellerName).toBe('Kedron Farms');
    expect(card?.lowStock).toBe(3);
    expect(card?.certifications).toEqual([
      { type: 'halal', label: 'Halal', artwork: 'halal' },
      { type: 'vegan', label: 'Vegan', artwork: 'vegan' },
    ]);
    const bare = cardOf(BESTSELLER, slugs);
    expect(bare?.sellerName).toBe('');
    expect(bare?.lowStock).toBeUndefined();
    expect(bare?.certifications).toEqual([]);
  });

  it.each([0, -1, 2.5, 100, '3', null])('shows no "Only N left" for onlyLeft %p', (onlyLeft) => {
    expect(cardOf({ ...BESTSELLER, onlyLeft }, new Map())?.lowStock).toBeUndefined();
  });

  it('drops a seal with any field missing or out of shape, keeps one per type and at most two', () => {
    const ok = { typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal' };
    expect(
      cardSealsOf([
        { ...ok, typeCode: 'Halal Seal' },
        { ...ok, typeName: '  ' },
        { ...ok, typeName: 'x'.repeat(201) },
        { ...ok, artworkKey: undefined },
        { ...ok, artworkKey: '<svg>' },
        'halal',
        ok,
        { ...ok, typeName: 'Halal again' },
        { typeCode: 'kosher', typeName: 'Kosher', artworkKey: 'kosher' },
        { typeCode: 'vegan', typeName: 'Vegan', artworkKey: 'vegan' },
      ]),
    ).toEqual([
      { type: 'halal', label: 'Halal', artwork: 'halal' },
      { type: 'kosher', label: 'Kosher', artwork: 'kosher' },
    ]);
    expect(cardSealsOf(null)).toEqual([]);
    expect(cardSealsOf({ typeCode: 'halal' })).toEqual([]);
  });

  it('shows no card for a price without tax, and no regular price in another currency', () => {
    const slugs = new Map([[MEAT, 'meat']]);
    expect(cardOf({ ...SPECIAL, taxInclusive: false }, slugs)).toBeNull();
    const card = cardOf({ ...SPECIAL, regularPrice: { amount: '9999', currency: 'NZD' } }, slugs);
    expect(card?.wasPrice).toBeUndefined();
    expect(
      cardOf({ ...SPECIAL, price: { amount: '2290', currency: 'NZD' } }, slugs)?.price,
    ).toEqual({
      amount: 2290,
      currency: 'NZD',
    });
  });

  it('drops a banner link that is not a site path, with its button, and an unknown image', async () => {
    const page = structuredClone(PAGE);
    page.page.slots[0]!.modules[0]!.config = {
      title: 'Hello',
      href: 'javascript:alert(1)',
      ctaLabel: 'Go',
      image: { ref: 'unknown', alt: 'x' },
    };
    serve({ ...REAL, 'storefront/pages/home': page });
    const home = await loadWith();
    expect(home.sections[0]).toEqual({
      kind: 'hero',
      set: {
        position: 'home.hero',
        autoplay: false,
        slides: [{ id: 'b1', title: 'Hello', placement: 'start', tone: 'dark', sponsored: false }],
      },
    });
  });
});

describe('home source: sellers near you', () => {
  const STORES = {
    items: [
      {
        slug: 'kedron-halal',
        name: 'Kedron halal butchers',
        serviceAreaCode: 'greater-brisbane',
        sellingSince: 2026,
        minimumOrder: { amount: '4000', currency: 'AUD' },
      },
      {
        slug: 'nz-bakery',
        name: 'Ponsonby Bakery',
        serviceAreaCode: 'auckland',
        sellingSince: 2025,
        minimumOrder: null,
      },
      {
        slug: 'no-minimum-told',
        name: 'Inala Spice House',
        serviceAreaCode: 'x',
        sellingSince: 2026,
      },
      { slug: 'Bad Slug', name: 'Dropped', serviceAreaCode: 'x', sellingSince: 2026 },
      { slug: 'kedron-halal', name: 'Duplicate', serviceAreaCode: 'x', sellingSince: 2026 },
    ],
    total: 5,
    page: 1,
    pageSize: 8,
  };

  it('shows the stores of the public store list, with their minimum-order line', async () => {
    serve({ ...REAL, 'sellers/stores': STORES });
    const home = await loadWith();
    expect(home.sections.map((s) => s.kind)).toContain('sellers');
    expect(calls).toContain('sellers/stores?pageSize=8');
    expect(home.sellers).toEqual([
      {
        id: 'kedron-halal',
        name: 'Kedron halal butchers',
        initials: 'KH',
        minimumOrder: 'A$40 minimum order',
      },
      {
        id: 'nz-bakery',
        name: 'Ponsonby Bakery',
        initials: 'PB',
        minimumOrder: 'No minimum order',
      },
      // A minimum that cannot be told shows no line, never "No minimum order".
      { id: 'no-minimum-told', name: 'Inala Spice House', initials: 'IS' },
    ]);
  });

  it('formats a minimum in its own currency', () => {
    const [store] = storesOf({
      items: [
        {
          slug: 'nz',
          name: 'Ponsonby',
          minimumOrder: { amount: '2500', currency: 'NZD' },
        },
      ],
    });
    expect(store?.minimumOrder).toBe('NZ$25 minimum order');
  });

  it('leaves the section out when the list is empty or fails', async () => {
    serve({ ...REAL, 'sellers/stores': { items: [], total: 0, page: 1, pageSize: 8 } });
    expect((await loadWith()).sections.map((s) => s.kind)).not.toContain('sellers');
    serve({ ...REAL, 'sellers/stores': 503 });
    const failed = await loadWith();
    expect(failed.sections.map((s) => s.kind)).not.toContain('sellers');
    expect(failed.sellers).toEqual([]);
  });
});

describe('home source: the hero slider', () => {
  const SLIDE = {
    id: '01990000-0000-7000-8000-000000001001',
    kind: 'promotion',
    title: 'Fresh this week',
    body: null,
    ctaLabel: null,
    image: null,
    textPosition: 'start',
    textTone: 'light',
    href: '/offers',
    sponsored: false,
  };
  const SLIDES = {
    position: 'home.hero',
    autoplay: true,
    slides: [SLIDE, { ...SLIDE, id: 'second', title: 'Second' }],
    nextChangeAt: null,
  };
  const hero = (sections: readonly HomeSection[]) => {
    const first = sections[0];
    return first?.kind === 'hero' ? first.set : undefined;
  };

  it('asks for the hero slides of the position with the rest of the page', async () => {
    serve({ ...REAL, 'storefront/slides': SLIDES });
    await loadWith();
    expect(calls).toContain('storefront/slides?position=home.hero');
  });

  it('shows the live slides in place of the layout banner', async () => {
    serve({ ...REAL, 'storefront/slides': SLIDES });
    const home = await loadWith();
    const set = hero(home.sections);
    expect(set?.slides.map((s) => s.title)).toEqual(['Fresh this week', 'Second']);
    expect(set?.autoplay).toBe(true);
    // The layout's banner is the stand-in only: it is neither a promo nor a slide here.
    expect(home.sections.map((s) => s.kind)).toEqual([
      'hero',
      'categories',
      'products',
      'products',
      'strip',
    ]);
  });

  it('drops an invalid slide and keeps the rest', async () => {
    serve({
      ...REAL,
      'storefront/slides': {
        ...SLIDES,
        slides: [
          { ...SLIDE, href: 'https://evil.test' },
          { ...SLIDE, id: 'ok', title: 'Kept' },
        ],
      },
    });
    expect(hero((await loadWith()).sections)?.slides.map((s) => s.title)).toEqual(['Kept']);
  });

  it('falls back to the layout banner as a one-slide slider while the library holds no live slide', async () => {
    serve({ ...REAL, 'storefront/slides': { ...SLIDES, slides: [] } });
    const set = hero((await loadWith()).sections);
    expect(set?.slides.map((s) => s.title)).toEqual(['Ramadan specials']);
    expect(set?.autoplay).toBe(false);
  });

  it('leaves the later banners of the layout as promos', async () => {
    const page = structuredClone(PAGE);
    page.page.slots[0]!.modules.push({
      id: 'b2',
      module: 'banner',
      config: { title: 'Sell with us', href: '/sell', ctaLabel: 'Join' } as never,
    });
    serve({
      ...REAL,
      'storefront/pages/home': page,
      'storefront/slides': { ...SLIDES, slides: [] },
    });
    const home = await loadWith();
    expect(home.sections.map((s) => s.kind).slice(0, 2)).toEqual(['hero', 'promos']);
    const promos = home.sections[1];
    expect(promos?.kind === 'promos' && promos.banners.map((b) => [b.id, b.variant])).toEqual([
      ['b2', 'secondary'],
    ]);
  });

  it('draws no hero when there is no live slide and no layout banner', async () => {
    const page = structuredClone(PAGE);
    page.page.slots[0]!.modules = [];
    serve({
      ...REAL,
      'storefront/pages/home': page,
      'storefront/slides': { ...SLIDES, slides: [] },
    });
    expect((await loadWith()).sections.map((s) => s.kind)).not.toContain('hero');
  });

  it('shows no sample hero when the slides read fails', async () => {
    const page = structuredClone(PAGE);
    page.page.slots[0]!.modules = [];
    serve({ ...REAL, 'storefront/pages/home': page, 'storefront/slides': 503 });
    expect((await loadWith()).sections.map((s) => s.kind)).not.toContain('hero');
  });

  it('shows the live slides even when the layout read fails', async () => {
    serve({ ...REAL, 'storefront/pages/home': 503, 'storefront/slides': SLIDES });
    const home = await loadWith();
    expect(home.sections.map((s) => s.kind)).toEqual(['hero', 'failed']);
    expect(home.sections.filter((s) => s.kind === 'hero')).toHaveLength(1);
  });

  it('has the sample slider while API_BASE_URL is empty', async () => {
    serve({ 'storefront/pages/home': OFF, 'catalog/categories': OFF, 'storefront/slides': OFF });
    const set = hero((await loadWith()).sections);
    expect(set?.slides.map((s) => s.href)).toEqual(['/offers', '/express', '/certified']);
  });
});
