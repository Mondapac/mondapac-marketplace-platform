import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_SELLER_FILTERS } from '../src/sellers/sellers-state.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import { loadProduct, loadSeller, loadSellers } from '../src/storefront/source.ts';

// The seller reads in source.ts with the API configured: which route they read, how a missing
// store differs from a fault, and the sellers page's paging and filters.

const reads = vi.hoisted(() => ({ answers: [] as ApiRead<unknown>[], paths: [] as string[] }));

vi.mock('../src/storefront/api.ts', () => ({
  apiGet: (path: string) => {
    reads.paths.push(path);
    return Promise.resolve(reads.answers.shift() ?? { kind: 'failed' });
  },
}));
vi.mock('next-intl/server', () => ({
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
});

describe('seller page read', () => {
  it('reads the store by the slug, with no delivery fee of the seller', async () => {
    reads.answers = [{ kind: 'ok', body: store('kedron') }];
    const shop = await loadSeller('kedron');
    expect(reads.paths).toEqual([
      'sellers/stores/kedron',
      'catalog/categories',
      'search/products?store=kedron&page=1&pageSize=48',
    ]);
    expect(shop?.name).toBe('Store kedron');
    expect(shop?.location).toBe('name of greater-brisbane');
    expect(shop !== undefined && 'deliveryFee' in shop).toBe(false);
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
