import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_SELLER_FILTERS, type SellerFilters } from '../src/sellers/sellers-state.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import { loadProduct, loadSeller, loadSellers } from '../src/storefront/source.ts';

// The seller reads in source.ts with the API configured: which route they read, how a missing
// store differs from a fault, and the sellers page's paging and filters.

interface Reads {
  answers: ApiRead<unknown>[];
  paths: string[];
  /** Whether the request carries the Market's session cookie, and what the buyer's reads answer. */
  session: boolean;
  /** The page's locale, with the extension the site adds (src/i18n/request.ts). */
  locale: string;
  mine: ApiRead<unknown>[];
  minePaths: string[];
  /** What the read of the opening hours answers, and for whom it was asked. */
  hours: unknown;
  hoursFor: string[];
}
const reads = vi.hoisted((): Reads => ({
  answers: [],
  paths: [],
  session: false,
  locale: 'en-u-ca-gregory-nu-latn',
  mine: [],
  minePaths: [],
  hours: undefined,
  hoursFor: [],
}));

vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string) => {
    reads.paths.push(path);
    return Promise.resolve(reads.answers.shift() ?? { kind: 'failed' });
  },
}));
vi.mock('../src/storefront/session.ts', () => ({
  hasSessionCookie: () => Promise.resolve(reads.session),
  sessionGet: (path: string) => {
    reads.minePaths.push(path);
    return Promise.resolve(reads.mine.shift() ?? { kind: 'failed' });
  },
}));
vi.mock('../src/store-hours/store-hours-source.ts', () => ({
  loadPageStoreHours: (sellerId: string) => {
    reads.hoursFor.push(sellerId);
    return Promise.resolve(reads.hours);
  },
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve(reads.locale),
  getTranslations: () =>
    Promise.resolve(Object.assign((code: string) => `name of ${code}`, { has: () => true })),
}));

const store = (slug: string) => ({
  slug,
  name: `Store ${slug}`,
  serviceAreaCode: 'greater-brisbane',
  sellingSince: 2026,
  minimumOrder: null,
});

beforeEach(() => {
  reads.answers = [];
  reads.paths = [];
  reads.session = false;
  reads.locale = 'en-u-ca-gregory-nu-latn';
  reads.mine = [];
  reads.minePaths = [];
  reads.hours = { enabled: false };
  reads.hoursFor = [];
});

describe('seller page read', () => {
  it('reads the store by the slug, with no delivery fee of the seller', async () => {
    reads.answers = [{ kind: 'ok', body: store('kedron') }];
    const shop = await loadSeller('kedron');
    expect(reads.paths).toEqual([
      'sellers/stores/kedron',
      'catalog/categories',
      'search/products?store=kedron&page=1&pageSize=48',
      // Its offers, for the Offers tab.
      'search/offers?limit=24&page=1&store=kedron',
    ]);
    expect(shop?.name).toBe('Store kedron');
    expect(shop?.location).toBe('name of greater-brisbane');
    expect(shop !== undefined && 'deliveryFee' in shop).toBe(false);
  });

  it('brings the opening hours of a store, none while they are off, and says when they failed', async () => {
    const sellerId = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
    const hoursOf = async (answer: unknown) => {
      reads.answers = [{ kind: 'ok', body: { ...store('kedron'), sellerId } }];
      reads.hours = answer;
      return loadSeller('kedron');
    };
    expect(await hoursOf({ enabled: false })).not.toHaveProperty('hours');
    const on = { enabled: true, asOf: '2027-01-05T02:00:00Z', stores: {} };
    expect((await hoursOf(on))?.hours).toEqual(on);
    expect((await hoursOf(undefined))?.hours).toBe('failed');
    expect(reads.hoursFor).toEqual([sellerId, sellerId, sellerId]);
  });

  it("asks in the page's language, and with no query for the default one", async () => {
    reads.locale = 'fa-u-ca-gregory-nu-latn';
    reads.answers = [
      {
        kind: 'ok',
        body: {
          ...store('kedron'),
          certifications: [{ code: 'halal', name: 'حلال', description: null }],
        },
      },
    ];
    const shop = await loadSeller('kedron');
    expect(reads.paths[0]).toBe('sellers/stores/kedron?locale=fa');
    expect(shop?.certificates).toEqual([{ type: 'halal', name: 'حلال' }]);
  });

  it("answers no store for the module's not-found and a malformed slug, without a read", async () => {
    reads.answers = [{ kind: 'failed', status: 404, code: 'sellers.store-not-found' }];
    expect(await loadSeller('gone')).toBeUndefined();
    expect(await loadSeller('../admin')).toBeUndefined();
    expect(await loadSeller('a'.repeat(51))).toBeUndefined();
    expect(reads.paths).toEqual(['sellers/stores/gone']);
  });

  it('throws on any other failure, a bare 404 included, so the page shows its error', async () => {
    reads.answers = [{ kind: 'failed', status: 404 }];
    await expect(loadSeller('kedron')).rejects.toThrow('the store read failed');
    reads.answers = [{ kind: 'failed', status: 503 }];
    await expect(loadSeller('kedron')).rejects.toThrow('the store read failed');
    reads.answers = [{ kind: 'failed' }];
    await expect(loadSeller('kedron')).rejects.toThrow('the store read failed');
  });

  it('keeps the sample while the API is off', async () => {
    reads.answers = [{ kind: 'off' }];
    const shop = await loadSeller('kedron');
    expect(shop?.name).toBe('Kedron Halal Butchers');
    expect(reads.paths).toEqual(['sellers/stores/kedron']);
    expect(shop?.storeProducts).toBeUndefined();
  });

  const ITEM = '01990000-0000-7000-8000-000000000900';
  const productsPage = (hasMore: boolean) => ({
    kind: 'ok' as const,
    body: {
      items: [
        { offerId: 'o', productId: ITEM, sellerId: 's', name: 'Lamb shoulder', categoryIds: [] },
      ],
      page: 1,
      pageSize: 24,
      hasMore,
    },
  });

  it("gives the store's live offers, and none when it has none or the read fails", async () => {
    const offers = (over: object) => ({
      kind: 'ok' as const,
      body: { items: [], hasMore: false, storeOffers: [], timeZone: 'Etc/UTC', ...over },
    });
    const shopWith = async (answer: ApiRead<unknown>) => {
      reads.answers = [
        { kind: 'ok', body: store('kedron') },
        { kind: 'ok', body: { categories: [] } },
        productsPage(false),
        answer,
      ];
      return loadSeller('kedron');
    };
    const card = {
      offerId: 'o',
      productId: ITEM,
      sellerId: 's',
      name: 'Lamb shoulder',
      categoryIds: [],
      price: { amount: '900', currency: 'AUD' },
      regularPrice: { amount: '1000', currency: 'AUD' },
      specialEndsAt: '2026-12-30T00:00:00Z',
    };
    expect((await shopWith(offers({ items: [card], hasMore: true })))?.offers).toMatchObject({
      lines: [],
      items: [{ name: 'Lamb shoulder', onSpecial: true }],
      hasMore: true,
    });
    expect(await shopWith(offers({}))).not.toHaveProperty('offers');
    expect(await shopWith({ kind: 'failed', status: 503 })).not.toHaveProperty('offers');
  });

  it("reads the store's products from search by store, cut into pages of 24", async () => {
    reads.answers = [
      { kind: 'ok', body: store('kedron') },
      { kind: 'ok', body: { categories: [] } },
      productsPage(false),
    ];
    const shop = await loadSeller('kedron');
    expect(reads.paths[2]).toBe('search/products?store=kedron&page=1&pageSize=48');
    expect(shop?.storeProducts).toMatchObject({ kind: 'ok', page: 1, hasMore: false });
    expect(shop?.storeProducts?.kind === 'ok' && shop.storeProducts.items[0]?.name).toBe(
      'Lamb shoulder',
    );
  });

  it('shows the page without products, not an error page, when the products read fails', async () => {
    reads.answers = [
      { kind: 'ok', body: store('kedron') },
      { kind: 'failed', status: 503 },
      { kind: 'ok', body: { categories: [] } },
    ];
    const shop = await loadSeller('kedron');
    expect(shop?.name).toBe('Store kedron');
    expect(shop?.storeProducts).toEqual({ kind: 'failed', page: 1 });
  });
});

const NO_DIRECTORY: ApiRead<unknown> = { kind: 'failed', status: 404 };

describe('sellers page read from the plain store list (no directory route yet)', () => {
  const page = (from: number, count: number, total: number) => ({
    kind: 'ok' as const,
    body: { items: Array.from({ length: count }, (_, i) => store(`s-${from + i}`)), total },
  });

  it('reads pages of 48 until the limit, with the sort the API knows', async () => {
    reads.answers = [NO_DIRECTORY, page(0, 48, 60), page(48, 12, 60)];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'popular', limit: 50 });
    expect(reads.paths.slice(1)).toEqual([
      'sellers/stores?sort=name&page=1&pageSize=48',
      'sellers/stores?sort=name&page=2&pageSize=48',
    ]);
    expect(results.items).toHaveLength(50);
    expect(results.total).toBe(60);
    expect(results.filtersOffered).toBe(false);
  });

  it('matches nothing for a filter it cannot answer, reading only the count', async () => {
    reads.answers = [NO_DIRECTORY, page(0, 1, 3)];
    const results = await loadSellers({
      filters: { ...NO_SELLER_FILTERS, sameDay: true },
      sort: 'newest',
      limit: 24,
    });
    expect(reads.paths.slice(1)).toEqual(['sellers/stores?pageSize=1']);
    expect(results.items).toEqual([]);
    expect(results.total).toBe(0);
    expect(results.all).toBe(3);
  });

  it('reads at most four pages for one view, however far Show more went', async () => {
    reads.answers = [NO_DIRECTORY, ...[0, 1, 2, 3, 4].map((n) => page(n * 48, 48, 1000))];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 1200 });
    expect(reads.paths).toHaveLength(5);
    expect(results.items).toHaveLength(192);
  });

  it('throws on a failed read and keeps the sample while the API is off', async () => {
    reads.answers = [NO_DIRECTORY, { kind: 'failed', status: 503 }];
    await expect(
      loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 24 }),
    ).rejects.toThrow('the store read failed');
    reads.answers = [{ kind: 'failed', status: 503 }];
    await expect(
      loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 24 }),
    ).rejects.toThrow('the store read failed');
    reads.answers = [{ kind: 'off' }];
    const sample = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 24 });
    expect(sample.total).toBe(18);
  });
});

describe('sellers page read from the directory', () => {
  const entry = (slug: string, extra: object = {}) => ({
    ...store(slug),
    sellerId: '01990000-0000-7000-8000-000000000001',
    serviceAreaName: 'Greater Brisbane',
    newStore: false,
    activities: [{ code: 'grocery', name: 'Grocery' }],
    certifications: [{ code: 'halal', name: 'Halal' }],
    delivery: ['pickup', 'same-day'],
    rating: { averageTimes100: 460, satisfiedPercent: 96, count: 48 },
    productCount: 120,
    freeDeliveryOver: { amount: '6000', currency: 'AUD' },
    ...extra,
  });
  const directory = (count: number, total = count) => ({
    kind: 'ok' as const,
    body: {
      items: Array.from({ length: count }, (_, i) => entry(`s-${i}`)),
      total,
      all: 20,
      page: 1,
      pageSize: 48,
      sorts: ['recommended', 'popular', 'top-rated', 'lowest-minimum', 'newest', 'name'],
      facets: {
        types: [{ code: 'grocery', name: 'Grocery', count: 12 }],
        certifications: [{ code: 'halal', name: 'Halal', count: 9 }],
        delivery: [
          { method: 'pickup', count: 11 },
          { method: 'instant', count: 0 },
          { method: 'same-day', count: 4 },
          { method: 'scheduled', count: 2 },
        ],
        minimums: [
          { id: 'none', count: 6 },
          { id: 'le-3000', max: { amount: '3000', currency: 'AUD' }, count: 10 },
        ],
        newStores: 5,
        rating: { min: 4, count: 8 },
        freeDelivery: 7,
        offers: 3,
      },
    },
  });

  it('sends every filter and the sort in one read and shows what the API answered', async () => {
    reads.answers = [directory(2, 2)];
    const results = await loadSellers({
      filters: {
        ...NO_SELLER_FILTERS,
        categories: ['grocery'],
        certifications: ['halal'],
        sameDay: true,
        delivery: ['pickup'],
        minimums: ['none'],
        newSellers: true,
        topRated: true,
        freeDelivery: true,
        offers: true,
      },
      sort: 'top-rated',
      limit: 12,
    });
    expect(reads.paths).toEqual([
      'search/stores/directory?type=grocery&cert=halal&delivery=same-day%2Cpickup&min=none&new=1&rating=4&free=1&offers=1&sort=top-rated&page=1&pageSize=48',
    ]);
    expect(results.filtersOffered).toBeUndefined();
    expect(results.total).toBe(2);
    expect(results.all).toBe(20);
    expect(results.sorts).toEqual([
      'recommended',
      'popular',
      'top-rated',
      'lowest-minimum',
      'newest',
      'name',
    ]);
    expect(results.facets.freeDelivery).toBe(7);
    expect(results.facets.offers).toBe(3);
    expect(results.facets.categories).toEqual([{ id: 'grocery', name: 'Grocery', count: 12 }]);
    expect(results.facets.delivery?.find((d) => d.id === 'instant')?.count).toBe(0);
    expect(results.facets.sameDay).toBe(4);
    expect(results.facets.topRated).toBe(8);
    expect(results.facets.minimums[1]?.bucket.max).toEqual({ amount: 3000, currency: 'AUD' });
    expect(results.items[0]).toMatchObject({
      city: 'Greater Brisbane',
      certifications: [{ type: 'halal', name: 'Halal' }],
      categories: [{ code: 'grocery', name: 'Grocery' }],
      delivery: ['pickup', 'same-day'],
      sameDay: true,
      ratings: { satisfaction: 96, count: 48 },
      productCount: 120,
      freeDeliveryOver: { amount: 6000, currency: 'AUD' },
    });
  });

  it('asks for the stores open now, and opens without the filter on an API that has none', async () => {
    const query = {
      filters: { ...NO_SELLER_FILTERS, openNow: true },
      sort: 'recommended',
      limit: 12,
    } as const;
    const known = directory(1);
    reads.answers = [
      { kind: 'ok', body: { ...known.body, facets: { ...known.body.facets, openNow: 1 } } },
    ];
    expect((await loadSellers(query)).facets.openNow).toBe(1);
    expect(reads.paths).toEqual([
      'search/stores/directory?open=1&sort=recommended&page=1&pageSize=48',
    ]);

    const refused = { kind: 'failed', status: 400, code: 'validation.failed' } as const;
    reads.answers = [refused, refused, directory(2)];
    const old = await loadSellers(query);
    expect(old.total).toBe(2);
    expect(old.facets).not.toHaveProperty('openNow');
    expect(reads.paths.at(-1)).not.toContain('open=1');

    // Only the refused one is left out: the rating filter stays when the API does not know "open".
    const both = { ...query, filters: { ...query.filters, topRated: true } };
    reads.answers = [refused, refused, directory(1)];
    await loadSellers(both);
    expect(reads.paths.at(-1)).toContain('rating=4');
    expect(reads.paths.at(-1)).not.toContain('open=1');
    reads.answers = [refused, directory(1)];
    await loadSellers(both);
    expect(reads.paths.at(-1)).toContain('open=1');
    expect(reads.paths.at(-1)).not.toContain('rating=4');
  });

  it('always names the sort, and leaves free delivery out while the Market gives none (null)', async () => {
    const { body } = directory(1);
    reads.answers = [
      {
        kind: 'ok',
        body: {
          ...body,
          items: [entry('s-0', { freeDeliveryOver: null })],
          facets: { ...body.facets, freeDelivery: null, offers: undefined },
        },
      },
    ];
    const results = await loadSellers({
      filters: NO_SELLER_FILTERS,
      sort: 'recommended',
      limit: 12,
    });
    expect(reads.paths).toEqual(['search/stores/directory?sort=recommended&page=1&pageSize=48']);
    expect(results.items[0]).not.toHaveProperty('freeDeliveryOver');
    expect(results.facets).not.toHaveProperty('freeDelivery');
    expect(results.facets).not.toHaveProperty('offers');
  });

  it('leaves out the rating group while ratings are off (facet null)', async () => {
    const answer = directory(1);
    reads.answers = [
      { kind: 'ok', body: { ...answer.body, facets: { ...answer.body.facets, rating: null } } },
    ];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'popular', limit: 12 });
    expect(results.facets.topRated).toBeUndefined();
  });

  it('reads again without the rating filter and sort when the API refuses them (ratings off)', async () => {
    reads.answers = [{ kind: 'failed', status: 400, code: 'validation.failed' }, directory(1)];
    const results = await loadSellers({
      filters: { ...NO_SELLER_FILTERS, topRated: true, sameDay: true, delivery: ['same-day'] },
      sort: 'top-rated',
      limit: 12,
    });
    expect(reads.paths[0]).toContain('rating=4');
    expect(reads.paths[1]).not.toContain('rating');
    expect(reads.paths[1]).toContain('sort=recommended');
    expect(reads.paths[1]).toContain('delivery=same-day&');
    expect(results.total).toBe(1);
  });

  it('tags a store new from the API, not from missing ratings', async () => {
    reads.answers = [
      {
        kind: 'ok',
        body: { ...directory(1).body, items: [entry('old', { rating: null, newStore: false })] },
      },
    ];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 12 });
    expect(results.items[0]?.newStore).toBe(false);
  });

  it('accepts a certification code with an underscore, as the API allows', async () => {
    reads.answers = [
      {
        kind: 'ok',
        body: {
          ...directory(1).body,
          items: [entry('s-0', { certifications: [{ code: 'organic_au', name: 'Organic' }] })],
        },
      },
    ];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 12 });
    expect(results.items[0]?.certifications).toEqual([{ type: 'organic_au', name: 'Organic' }]);
  });

  it('reads the next page for Show more', async () => {
    reads.answers = [directory(48, 60), directory(12, 60)];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 50 });
    expect(reads.paths.map((p) => p.match(/page=(\d+)/)?.[1])).toEqual(['1', '2']);
    expect(results.items).toHaveLength(50);
  });

  it('refuses a store of the wrong shape whole', async () => {
    const answer = directory(1);
    reads.answers = [
      { kind: 'ok', body: { ...answer.body, items: [entry('s-0', { delivery: ['teleport'] })] } },
    ];
    await expect(
      loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 12 }),
    ).rejects.toThrow('not the expected shape');
  });

  it('throws when the directory fails with a service error (no fallback to a wrong list)', async () => {
    reads.answers = [{ kind: 'failed', status: 503, code: 'search.unavailable' }];
    await expect(
      loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 12 }),
    ).rejects.toThrow('the store read failed');
  });
});

describe('sample mode (API off)', () => {
  it('has no API photo fields: a sample product has only local placeholders and no thumb list', async () => {
    reads.answers = [{ kind: 'off' }];
    const product = await loadProduct('whole-chicken');
    expect(product).toBeDefined();
    expect(reads.paths).toEqual([]);
    expect(product?.photos.length).toBeGreaterThan(0);
    for (const photo of product?.photos ?? [])
      expect(photo).toMatch(/^\/placeholders\/[a-z-]+\.jpg$/);
    expect(product?.photoThumbs).toBeUndefined();
  });

  it('has no store products read for a sample seller', async () => {
    reads.answers = [{ kind: 'off' }];
    const shop = await loadSeller('kedron');
    expect(shop?.storeProducts).toBeUndefined();
    expect(shop?.products?.length).toBeGreaterThan(0);
    for (const p of shop?.products ?? []) {
      expect(p.imageUrl === undefined || p.imageUrl.startsWith('/placeholders/')).toBe(true);
    }
  });
});

// The two bodies below were written by the real controller of `GET search/stores/directory`
// (its HTTP test with both Market fixtures, AU and the synthetic ZZ), so the page's parser
// is checked against what the API sends, not against a made-up shape.
describe('sellers page read of the API-written directory body', () => {
  it.each(['AU', 'ZZ'])('reads the body of Market %s', async (market) => {
    const body = JSON.parse(
      readFileSync(new URL(`./fixtures/store-directory-${market}.json`, import.meta.url), 'utf8'),
    ) as unknown;
    reads.answers = [{ kind: 'ok', body }];
    const results = await loadSellers({ filters: NO_SELLER_FILTERS, sort: 'name', limit: 12 });
    expect(results.items).toHaveLength(1);
    expect(results.items[0]).toMatchObject({
      id: 'alis-butcher',
      certifications: [{ type: 'halal', name: 'Halal' }],
      categories: [{ code: 'butcher', name: 'Butcher' }],
      delivery: ['pickup'],
      ratings: { satisfaction: 95, count: 20 },
      productCount: 7,
      freeDeliveryOver: { amount: 5000, currency: market === 'AU' ? 'AUD' : 'JPY' },
      newStore: true,
    });
    expect(results.total).toBe(1);
    expect(results.all).toBe(3);
    expect(results.facets.topRated).toBe(1);
    expect(results.facets.delivery).toHaveLength(4);
    expect(results.facets).toMatchObject({ freeDelivery: 1, offers: 0 });
    expect(results.sorts?.[0]).toBe('recommended');
    expect(results.facets.minimums.map((m) => m.id)).toEqual(['none', 'le-3000']);
  });
});

// The body of `GET search/stores/directory/me`, written by the real controller in its HTTP test.
const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/store-directory-${name}.json`, import.meta.url), 'utf8'),
  );

describe('Search stores and Stores I follow', () => {
  const query = (extra: Partial<SellerFilters> = {}, search?: string) => ({
    filters: { ...NO_SELLER_FILTERS, ...extra },
    search,
    sort: 'name' as const,
    limit: 12,
  });
  const ok = (name: string): ApiRead<unknown> => ({ kind: 'ok', body: fixture(name) });

  it('sends the text with the filters; without a session only the public list is read', async () => {
    reads.answers = [ok('AU')];
    const results = await loadSellers(query({ newSellers: true }, 'ali & sons'));
    const sent = new URLSearchParams(reads.paths[0]!.split('?')[1]);
    expect(reads.paths[0]).toMatch(/^search\/stores\/directory\?/);
    expect(sent.get('q')).toBe('ali & sons');
    expect(sent.get('new')).toBe('1');
    expect(reads.minePaths).toEqual([]);
    expect(results.personal).toBeUndefined();
    expect(results.facets.following).toBeUndefined();
  });

  it.each(['AU', 'ZZ'])(
    'reads the signed-in list of Market %s past the shared reads',
    async (market) => {
      reads.session = true;
      reads.mine = [ok(`me-${market}`)];
      const results = await loadSellers(query({ following: true }));
      expect(reads.paths).toEqual([]);
      expect(reads.minePaths).toHaveLength(1);
      expect(reads.minePaths[0]).toMatch(/^search\/stores\/directory\/me\?.*&following=1$/);
      expect(results).toMatchObject({ personal: true, total: 1, facets: { following: 1 } });
      expect(results.items.map((s) => s.id)).toEqual(['alis-butcher']);
    },
  );

  it('hides the option when the API cannot tell the follows (null)', async () => {
    reads.session = true;
    const body = fixture('me-AU') as { facets: Record<string, unknown> };
    body.facets['following'] = null;
    reads.mine = [{ kind: 'ok', body }];
    const results = await loadSellers(query());
    expect(results.personal).toBe(true);
    expect(results.facets.following).toBeUndefined();
  });

  it('never sends following on the public read: a visitor is asked to sign in, no store listed', async () => {
    reads.answers = [ok('AU')];
    const results = await loadSellers(query({ following: true }));
    expect(reads.paths[0]).not.toContain('following');
    expect(results).toMatchObject({ signInToFollow: true, items: [], total: 0, all: 3 });
  });

  it('takes an ended session as a visitor', async () => {
    reads.session = true;
    reads.mine = [{ kind: 'failed', status: 401 }];
    reads.answers = [ok('AU')];
    expect(await loadSellers(query({ following: true }))).toMatchObject({ signInToFollow: true });
    reads.mine = [{ kind: 'failed', status: 401 }];
    reads.answers = [ok('AU')];
    const plain = await loadSellers(query());
    expect(plain.items).toHaveLength(1);
    expect(plain.personal).toBeUndefined();
  });

  it('on a fault shows the public list, but never as the stores the buyer follows', async () => {
    reads.session = true;
    reads.mine = [{ kind: 'failed', status: 503 }];
    reads.answers = [ok('AU')];
    expect((await loadSellers(query())).items).toHaveLength(1);
    reads.mine = [{ kind: 'failed', status: 503 }];
    await expect(loadSellers(query({ following: true }))).rejects.toThrow();
  });

  it('opens with no store, not an error, for a text the API refuses', async () => {
    const refused: ApiRead<unknown> = { kind: 'failed', status: 400, code: 'validation.failed' };
    reads.answers = [refused, refused, ok('AU')];
    const results = await loadSellers(query({}, 'a or b or c'));
    expect(reads.paths[2]).not.toContain('q=');
    expect(results).toMatchObject({ items: [], total: 0, all: 3 });
  });

  it('keeps sample mode working: a name search, and sign-in for the followed stores', async () => {
    reads.answers = [{ kind: 'off' }, { kind: 'off' }];
    const found = await loadSellers(query({}, 'kedr'));
    expect(found.items.map((s) => s.id)).toEqual(['kedron']);
    expect(await loadSellers(query({ following: true }))).toMatchObject({ signInToFollow: true });
  });
});
