// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { OffersPage } from '../src/offers/offers-page.tsx';
import { offersFilterOf, offersHref } from '../src/offers/offers-filter.ts';
import { offersChunkOf, offersPath, withCurrentChoices } from '../src/storefront/offers.ts';
import { storeOfferLinesOf } from '../src/storefront/store-offers.ts';
import { FALLBACK_LISTING_SETTINGS } from '../src/catalog/listing-settings.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import { loadOffers } from '../src/storefront/source.ts';

// The Offers page: the checks on the offers answer, the read of source.ts with the API on (which
// route, failure is never an empty page) and the page's states.

const reads = vi.hoisted(() => ({
  answers: new Map<string, ApiRead<unknown>>(),
  paths: [] as string[],
}));

vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string) => {
    reads.paths.push(path);
    return Promise.resolve(reads.answers.get(path.split('?')[0]!) ?? { kind: 'failed' });
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () =>
    Promise.resolve(Object.assign((code: string) => code, { has: () => true })),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('../src/storefront/photo-source.ts', () => ({ photoUrls: () => Promise.resolve(null) }));
vi.mock('../src/catalog/browse-crumb.tsx', () => ({
  BrowseCrumb: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('../src/home/add-control.tsx', () => ({ AddControl: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/offers',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const ZONE = 'America/New_York';
const NO_FACETS = { categories: [], areas: [] };
/** "Buy 2, get 1 free" of a store on two named products and three more. */
const LINE = {
  store: 'farm',
  storeName: 'Farm & Co',
  kind: 'buy-get',
  reward: { kind: 'percent', bps: 10_000, amount: null },
  cap: null,
  minSpend: null,
  buyQty: 2,
  getQty: 1,
  groupQty: null,
  maxShareBps: null,
  limitedUnits: false,
  usesPerCustomer: 1,
  timesPerOrder: null,
  combinable: false,
  endsAt: '2026-12-31T05:00:00Z',
  productCount: 5,
  products: [
    { productId: '0199aaaa-0000-7000-8000-000000000201', name: 'Beef mince', quantity: null },
    { productId: '0199aaaa-0000-7000-8000-000000000202', name: 'Lamb chops', quantity: null },
  ],
};

afterEach(() => {
  cleanup();
  reads.answers.clear();
  reads.paths.length = 0;
});

const special = (n: number, over: Record<string, unknown> = {}) => ({
  offerId: `0199aaaa-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`,
  productId: `0199aaaa-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`,
  sellerId: '0199aaaa-0000-7000-8000-000000000003',
  name: `Special ${n}`,
  shortText: null,
  categoryIds: [],
  primaryImage: null,
  price: { amount: '2290', currency: 'AUD' },
  regularPrice: { amount: '2490', currency: 'AUD' },
  specialEndsAt: '2026-12-30T00:00:00Z',
  ...over,
});

describe('offersChunkOf', () => {
  it('makes a card of each special, with the was price and the special pill', () => {
    const chunk = offersChunkOf(
      { items: [special(1), special(2, { regularPrice: null })], hasMore: false },
      new Map(),
      null,
    );
    expect(chunk?.cards.map((c) => c.name)).toEqual(['Special 1', 'Special 2']);
    expect(chunk?.cards[0]!.wasPrice).toEqual({ amount: 2490, currency: 'AUD' });
    // The was-price rule withheld the regular price: still on special, no saving shown.
    expect(chunk?.cards[1]!.wasPrice).toBeUndefined();
    expect(chunk?.cards[1]!.onSpecial).toBe(true);
  });

  it('fails on an answer that is no shelf, and drops a malformed item', () => {
    expect(offersChunkOf(null, new Map(), null)).toBeUndefined();
    expect(offersChunkOf({ items: 'x', hasMore: false }, new Map(), null)).toBeUndefined();
    // No boolean hasMore: an answer of an API that does not page is not read as a whole shelf.
    expect(offersChunkOf({ items: [special(1)] }, new Map(), null)).toBeUndefined();
    expect(
      offersChunkOf({ items: [special(1), { name: 5 }], hasMore: true }, new Map(), null),
    ).toMatchObject({ cards: [{ name: 'Special 1' }], hasMore: true });
  });
});

const shelf = (items: unknown[], hasMore = false) =>
  ({ kind: 'ok', body: { items, hasMore } }) as const;

describe('loadOffers', () => {
  it('reads the offers route in chunks of 24, page by page', async () => {
    reads.answers.set('search/offers', shelf([special(1)]));
    const page = await loadOffers();
    expect(reads.paths).toContain(offersPath(1));
    expect(offersPath(2)).toBe('search/offers?limit=24&page=2');
    expect(offersPath(1, { category: 'c1', store: 'farm' })).toBe(
      'search/offers?limit=24&page=1&category=c1&store=farm',
    );
    expect(page).toMatchObject({
      kind: 'ok',
      items: [{ name: 'Special 1' }],
      page: 1,
      pageSize: 24,
      hasMore: false,
    });
  });

  it('cuts page 2 from the chunks and says when more follow', async () => {
    const all = Array.from({ length: 30 }, (_, i) => special(i + 1));
    reads.answers.set('search/offers', shelf(all, true));
    const page = await loadOffers(1, { pageSize: 12, span: 1 });
    expect(page).toMatchObject({ kind: 'ok', hasMore: true });
    expect(page.kind === 'ok' && page.items).toHaveLength(12);
    const second = await loadOffers(2, { pageSize: 12, span: 2 });
    // Two pages as one list: items 13 to 36 of the shelf.
    expect(second.kind === 'ok' && second.items[0]!.name).toBe('Special 13');
  });

  it('gives a card the department of its category, so its illustration is the right one', async () => {
    const dept = '0199aaaa-0000-7000-8000-0000000000d1';
    const child = '0199aaaa-0000-7000-8000-0000000000c1';
    reads.answers.set('catalog/categories', {
      kind: 'ok',
      body: {
        categories: [
          { id: dept, parentId: null, slug: 'meat', name: 'Meat' },
          { id: child, parentId: dept, slug: 'beef', name: 'Beef' },
        ],
      },
    });
    reads.answers.set('search/offers', shelf([special(1, { categoryIds: [child] })]));
    const page = await loadOffers();
    // The card's category is the department ("meat"), not the deeper category ("beef"), which has
    // no illustration of its own and would show the general shopping bag.
    expect(page).toMatchObject({ kind: 'ok', items: [{ category: 'meat' }] });
  });

  it('is failed, not empty, when the read fails', async () => {
    expect(await loadOffers()).toEqual({ kind: 'failed', filter: {} });
  });

  it('is an empty page when nothing is on special', async () => {
    reads.answers.set('search/offers', shelf([]));
    expect(await loadOffers()).toEqual({
      kind: 'ok',
      items: [],
      page: 1,
      pageSize: 24,
      hasMore: false,
      filter: {},
      facets: NO_FACETS,
      lines: [],
    });
  });

  const TREE = {
    kind: 'ok',
    body: {
      categories: [
        { id: 'd1', parentId: null, slug: 'meat', name: 'Meat' },
        { id: 'd2', parentId: null, slug: 'bakery', name: 'Bakery' },
      ],
    },
  } as const;
  const facets = {
    categories: [
      { id: 'd1', count: 3 },
      { id: 'gone', count: 1 },
      { id: 'd2', count: 2 },
    ],
    areas: [
      { code: 'north', name: 'North side', count: 4 },
      { code: 'south', name: null, count: 1 },
    ],
  };

  it('asks for the category by its id, and names the choices with their counts', async () => {
    reads.answers.set('catalog/categories', TREE);
    reads.answers.set('search/offers', {
      kind: 'ok',
      body: { items: [special(1)], hasMore: false, facets, storeOffers: [LINE], timeZone: ZONE },
    });
    const page = await loadOffers(1, undefined, { category: 'meat', area: 'north' });
    expect(reads.paths).toContain('search/offers?limit=24&page=1&category=d1&area=north');
    expect(page).toMatchObject({
      kind: 'ok',
      filter: { category: 'meat', area: 'north' },
      facets: {
        categories: [
          { value: 'meat', name: 'Meat', count: 3 },
          { value: 'bakery', name: 'Bakery', count: 2 },
        ],
        areas: [
          { value: 'north', name: 'North side', count: 4 },
          { value: 'south', name: 'south', count: 1 },
        ],
      },
      lines: [{ storeName: 'Farm & Co', kind: 'buy-get' }],
    });
  });

  it('takes an unknown category off, and fails when the categories cannot be read', async () => {
    reads.answers.set('search/offers', shelf([special(1)]));
    reads.answers.set('catalog/categories', TREE);
    expect(await loadOffers(1, undefined, { category: 'gone' })).toMatchObject({ filter: {} });
    reads.answers.delete('catalog/categories');
    expect(await loadOffers(1, undefined, { category: 'meat' })).toEqual({
      kind: 'failed',
      filter: { category: 'meat' },
    });
  });
});

describe('storeOfferLinesOf', () => {
  const read = (over: Record<string, unknown>) =>
    storeOfferLinesOf({ timeZone: ZONE, storeOffers: [{ ...LINE, ...over }] });

  it('reads a line, and leaves out one that would be told with fewer terms', () => {
    expect(read({})).toHaveLength(1);
    for (const broken of [
      { kind: 'cashback' },
      { reward: { kind: 'percent', bps: 0 } },
      { reward: { kind: 'fixed', amount: { amount: '-5', currency: 'AUD' } } },
      { cap: { amount: 'x', currency: 'AUD' } },
      { minSpend: undefined },
      { getQty: null },
      { usesPerCustomer: 0 },
      { combinable: undefined },
      { endsAt: 'soon' },
      { store: '../admin' },
      { products: [] },
      { kind: 'multi-buy', groupQty: 3 },
      { limitedUnits: undefined },
      { kind: 'bundle' },
    ])
      expect(read(broken), JSON.stringify(broken)).toEqual([]);
    expect(storeOfferLinesOf({ storeOffers: [LINE], timeZone: 'Nowhere/Else' })).toEqual([]);
    expect(storeOfferLinesOf({ storeOffers: 'x', timeZone: ZONE })).toEqual([]);
  });
});

describe('offersFilterOf and offersHref', () => {
  it('reads the address and writes it back in one order, without page 1', () => {
    const filter = offersFilterOf({ store: 'farm', category: ['meat', 'x'], area: 'a b', q: '1' });
    expect(filter).toEqual({ category: 'meat', store: 'farm' });
    expect(offersHref(filter)).toBe('/offers?category=meat&store=farm');
    expect(offersHref(filter, 2)).toBe('/offers?category=meat&store=farm&page=2');
    expect(offersHref({})).toBe('/offers');
  });
});

type Ok = Extract<Parameters<typeof OffersPage>[0]['page'], { kind: 'ok' }>;
const okPage = (over: Partial<Ok> = {}): Ok => ({
  kind: 'ok',
  items: [],
  page: 1,
  pageSize: 24,
  hasMore: false,
  filter: {},
  facets: NO_FACETS,
  lines: [],
  ...over,
});
const lineOf = (over: Record<string, unknown> = {}) =>
  storeOfferLinesOf({ timeZone: ZONE, storeOffers: [{ ...LINE, ...over }] })[0]!;

function show(
  page: Parameters<typeof OffersPage>[0]['page'],
  settings = FALLBACK_LISTING_SETTINGS,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <OffersPage page={page} settings={settings} through={page.kind === 'ok' ? page.page : 1} />
    </NextIntlClientProvider>,
  );
}

describe('OffersPage', () => {
  it('lists the specials under the heading with a count and a link to each product', () => {
    const chunk = offersChunkOf(
      { items: [special(1), special(2)], hasMore: false },
      new Map(),
      null,
    );
    show(okPage({ items: chunk!.cards, hasMore: false }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Offers');
    expect(screen.getByText('2 products on offer')).toBeTruthy();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(within(screen.getAllByRole('article')[0]!).getByRole('link').textContent).toBe(
      'Special 1',
    );
  });

  it('says plainly when there are no offers', () => {
    show(okPage({}));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No offers right now');
  });

  it('says it could not load, with Try again, never "no offers"', () => {
    show({ kind: 'failed', filter: { area: 'north' } });
    expect(screen.getByRole('alert').textContent).toContain('We could not load the offers');
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe(
      '/offers?area=north',
    );
    expect(screen.queryByText('No offers right now')).toBeNull();
  });

  it('offers the next page of a long shelf as numbered pages by default', () => {
    const chunk = offersChunkOf({ items: [special(1)], hasMore: true }, new Map(), null);
    show(okPage({ items: chunk!.cards, hasMore: true }));
    expect(screen.getByRole('link', { name: /Next/ }).getAttribute('href')).toBe('/offers?page=2');
    // The count of a whole shelf is not said for a part of it.
    expect(screen.queryByText(/products on offer/)).toBeNull();
  });

  const facets = {
    categories: [
      { value: 'meat', name: 'Meat', count: 3 },
      { value: 'bakery', name: 'Bakery', count: 2 },
    ],
    areas: [{ value: 'north', name: 'North side', count: 5 }],
  };

  it('filters by category in the address, keeps the rest, and hides a group of one choice', () => {
    show(okPage({ filter: { category: 'meat', store: 'farm' }, storeName: 'Farm & Co', facets }));
    const chips = within(screen.getByRole('navigation', { name: 'Category' }));
    expect(chips.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['All', '/offers?store=farm'],
      ['Meat3, 3 products', '/offers?category=meat&store=farm'],
      ['Bakery2, 2 products', '/offers?category=bakery&store=farm'],
    ]);
    expect(chips.getAllByRole('link')[1]!.getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('navigation', { name: 'Store area' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Remove filter: Farm & Co' }).getAttribute('href'),
    ).toBe('/offers?category=meat');
    // Filtered to nothing is not "no offers".
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No offers match');
    expect(screen.getByRole('link', { name: 'See all offers' }).getAttribute('href')).toBe(
      '/offers',
    );
  });

  it("tells a store's offer with its goods, its limits and its last day in the Market's zone", () => {
    show(okPage({ lines: [lineOf()] }));
    const line = within(
      within(screen.getByRole('region', { name: 'Offers from stores' })).getByRole('listitem'),
    );
    expect(line.getByRole('heading', { level: 3 }).textContent).toBe('Buy 2, get 1 free');
    expect(line.getByText(/and 3 more/)).toBeTruthy();
    expect(
      line.getByText(
        'The discount is on the cheapest items · Once per customer (log in to use it) · Not with other discounts',
      ),
    ).toBeTruthy();
    // It ends at midnight of the Market: the 30th is the last day there, already the 31st in UTC.
    expect(line.getByText(/^Ends 30 Dec 2026$|^Ends Dec 30, 2026$/)).toBeTruthy();
    expect(line.getByRole('link', { name: /Farm & Co/ }).getAttribute('href')).toBe('/s/farm');
    expect(screen.queryByText('No offers right now')).toBeNull();
  });

  it.each([
    [{ kind: 'sale', reward: { kind: 'percent', bps: 1250 } }, '12.5% off'],
    [
      { kind: 'cart', minSpend: { amount: '5000', currency: 'AUD' } },
      'A$10 off when you spend A$50 or more',
    ],
    [{ kind: 'cart' }, 'A$10 off your order from this store'],
    [{ kind: 'buy-get', reward: { kind: 'percent', bps: 5000 } }, 'Buy 2, get 1 more at 50% off'],
    [{ kind: 'buy-get' }, 'Buy 2, get 1 more at A$10 off each'],
    [{ kind: 'multi-buy', groupQty: 3 }, 'Any 3 for A$10'],
    [{ kind: 'multi-buy', groupQty: 3, productCount: 1 }, '3 for A$10'],
  ])('says %o as "%s"', (over, words) => {
    const reward = { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } };
    show(okPage({ lines: [lineOf({ reward, ...over })] }));
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(words);
  });

  it('tells a set with every product and how many of each, and the limits of a fixed amount', () => {
    const products = LINE.products.map((row, index) => ({ ...row, quantity: index === 0 ? 3 : 1 }));
    const reward = { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } };
    const over = { kind: 'bundle', reward, maxShareBps: 5000, limitedUnits: true };
    show(okPage({ lines: [lineOf({ ...over, productCount: 2, products })] }));
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(
      'Buy these together, save A$10',
    );
    expect(screen.getByRole('link', { name: 'Beef mince × 3' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Lamb chops' })).toBeTruthy();
    expect(
      screen.getByText(/^Discount is never more than 50% of the price · Limited quantity/),
    ).toBeTruthy();
  });

  it('says that the free one is held to a share when the items differ', () => {
    show(okPage({ lines: [lineOf({ maxShareBps: 7000 })] }));
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Buy 2, get 1 free');
    expect(screen.getByText(/Up to 70% off if the items are different/)).toBeTruthy();
  });

  it('heads the products under the lines, and keeps the way to the stores beside a category', () => {
    const cards = offersChunkOf({ items: [special(1)], hasMore: false }, new Map(), null)!.cards;
    show(okPage({ lines: [lineOf()], items: cards }));
    expect(screen.getByRole('heading', { level: 2, name: 'Products on offer' })).toBeTruthy();
    cleanup();
    show(okPage({ filter: { category: 'meat' }, items: cards, facets }));
    expect(screen.queryByRole('heading', { name: 'Products on offer' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Stores with offers' }).getAttribute('href')).toBe(
      '/sellers?offers=1',
    );
  });

  it('shows the choice in use first, with 0, when nothing is under it', () => {
    const named = { category: 'Seafood', area: undefined };
    const shown = withCurrentChoices(facets, { category: 'seafood', area: 'nowhere' }, named);
    expect(shown.categories.map(({ name, count }) => [name, count])).toEqual([
      ['Seafood', 0],
      ['Meat', 3],
      ['Bakery', 2],
    ]);
    expect(shown.areas).toEqual(facets.areas);
    expect(withCurrentChoices(facets, { category: 'meat' }, { category: 'Meat' })).toEqual(facets);
  });

  it('folds the lines past three, and leaves them out of the later pages', () => {
    const lines = Array.from({ length: 5 }, () => lineOf());
    show(okPage({ lines }));
    expect(screen.getByText('Show 2 more offers')).toBeTruthy();
    cleanup();
    const cards = offersChunkOf({ items: [special(1)], hasMore: false }, new Map(), null)!.cards;
    show(okPage({ lines, items: cards, page: 2 }));
    expect(screen.queryByText('Offers from stores')).toBeNull();
  });
});
