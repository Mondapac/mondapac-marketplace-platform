import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import request from 'supertest';
import { ListStoreDirectory } from '../src/modules/search/application/use-cases/list-store-directory.use-case';
import type { DirectoryPage } from '../src/modules/search/domain/store-directory';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /search/stores/directory over HTTP (storefront sellers page filters, phases 1 and 3): the real
// guards, rate limiter and controller with a stubbed use case. Proves anonymous access, the
// Market, the strict query string, the JSON allow-list (money as strings, no first-approval
// instant), `no-store` and each refusal's status. The use case has its own spec. Both Market
// fixtures (AU and the synthetic ZZ).

describe.each(TEST_MARKETS)('store directory over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const pageOf = (): DirectoryPage => ({
    items: [
      {
        sellerId: '01990000-0000-7000-8000-000000000001' as never,
        slug: 'alis-butcher',
        name: "Ali's Butcher",
        serviceAreaCode: 'area-1',
        serviceAreaName: 'Area one',
        sellingSince: 2026,
        firstApprovedAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
        newStore: true,
        minimumOrder: { amount: 3000n, currency },
        logo: null,
        activities: [{ code: 'butcher', name: 'Butcher' }],
        certifications: [{ code: 'halal', name: 'Halal' }],
        delivery: ['pickup'],
        rating: { averageTimes100: 460, satisfiedPercent: 95, count: 20 },
        productCount: 7,
        freeDeliveryOver: { amount: 5000n, currency },
      },
    ],
    total: 1,
    all: 3,
    page: 1,
    pageSize: 12,
    sorts: ['recommended', 'popular', 'top-rated', 'lowest-minimum', 'newest', 'name'],
    facets: {
      types: [{ code: 'butcher', name: 'Butcher', count: 1 }],
      certifications: [{ code: 'halal', name: 'Halal', count: 1 }],
      delivery: [
        { method: 'pickup', count: 1 },
        { method: 'instant', count: 0 },
        { method: 'same-day', count: 0 },
        { method: 'scheduled', count: 0 },
      ],
      minimums: [
        { id: 'none', count: 0 },
        { id: 'le-3000', max: { amount: 3000n, currency }, count: 1 },
      ],
      newStores: 1,
      rating: { min: 4, count: 1 },
      freeDelivery: 1,
      offers: 0,
    },
  });

  let app: NestExpressApplication;
  let next: unknown;
  let calls: { actor: string; market: string; input: unknown }[];
  const get = (query: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(`/search/stores/directory${query}`)
      .set({ 'x-market-id': code, ...headers });

  beforeEach(async () => {
    calls = [];
    next = ok(pageOf());
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(ListStoreDirectory).useValue({
          execute: (
            context: { actor: { kind: string }; market: { marketId: string } },
            input: unknown,
          ) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId, input });
            return Promise.resolve(next);
          },
        }),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers a visitor with no session, in the request Market, with the allow-listed JSON', async () => {
    const response = await get(
      '?type=butcher,grocery&cert=halal&delivery=pickup&min=le-3000&new=1&rating=4&free=1&offers=1&sort=newest&page=2&pageSize=24',
      { cookie: `__Host-session-customer-${code}=whatever` },
    );

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(calls).toEqual([
      {
        actor: 'anonymous',
        market: code,
        input: {
          type: 'butcher,grocery',
          cert: 'halal',
          delivery: 'pickup',
          min: 'le-3000',
          new: '1',
          rating: '4',
          free: '1',
          offers: '1',
          sort: 'newest',
          page: 2,
          pageSize: 24,
        },
      },
    ]);
    const body = response.body as Record<string, unknown> & { items: Record<string, unknown>[] };
    expect(Object.keys(body.items[0]!).sort()).toEqual(
      [
        'activities',
        'certifications',
        'delivery',
        'freeDeliveryOver',
        'logo',
        'minimumOrder',
        'name',
        'newStore',
        'productCount',
        'rating',
        'sellerId',
        'sellingSince',
        'serviceAreaCode',
        'serviceAreaName',
        'slug',
      ].sort(),
    );
    expect(body.items[0]!.minimumOrder).toEqual({ amount: '3000', currency });
    expect(body.items[0]!.freeDeliveryOver).toEqual({ amount: '5000', currency });
    expect(body).toMatchObject({
      total: 1,
      all: 3,
      page: 1,
      pageSize: 12,
      facets: {
        minimums: [
          { id: 'none', count: 0 },
          { id: 'le-3000', max: { amount: '3000', currency } },
        ],
        freeDelivery: 1,
        offers: 0,
      },
    });
  });

  it('leaves the minimum out when it cannot be told, and keeps null for no minimum', async () => {
    const page = pageOf();
    const unknown = { ...page.items[0]! };
    delete (unknown as { minimumOrder?: unknown }).minimumOrder;
    next = ok({ ...page, items: [unknown, { ...page.items[0]!, slug: 'b', minimumOrder: null }] });
    const response = await get('');

    const items = (response.body as { items: Record<string, unknown>[] }).items;
    expect('minimumOrder' in items[0]!).toBe(false);
    expect(items[1]!.minimumOrder).toBeNull();
  });

  it.each([
    ['an unknown parameter', '?q=tea', 'q'],
    ['a repeated type', '?type=a&type=b', 'type'],
    ['a bracketed cert', '?cert[a]=1', 'cert[a]'],
    ['a non-numeric page', '?page=two', 'page'],
    ['a negative pageSize', '?pageSize=-1', 'pageSize'],
  ])('answers 400 for %s without calling the use case', async (_name, query, path) => {
    const response = await get(query);

    expect(response.status).toBe(400);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: expect.arrayContaining([expect.objectContaining({ path })]) as unknown },
    });
    expect(calls).toEqual([]);
  });

  it('maps the use case refusals: validation 400, unavailable 503', async () => {
    next = err({ code: 'validation.failed', fields: [{ path: 'rating', code: 'ratings-off' }] });
    const invalid = await get('?rating=4');
    next = err({ code: 'search.unavailable' });
    const unavailable = await get('');

    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'rating', code: 'ratings-off' }] },
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ statusCode: 503, code: 'search.unavailable' });
  });

  it('refuses the market-less request before the use case', async () => {
    const response = await request(app.getHttpServer()).get('/search/stores/directory');

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(calls).toEqual([]);
  });
});

describe.each(TEST_MARKETS)('store directory with the real use case in market %s', (code) => {
  let app: NestExpressApplication;
  beforeEach(async () => {
    ({ app } = await createTestApp({}));
  });
  afterEach(async () => {
    await app.close();
  });

  it('refuses a bad filter value as 400 validation.failed, before any read', async () => {
    const response = await request(app.getHttpServer())
      .get('/search/stores/directory?delivery=drone&sort=price')
      .set({ 'x-market-id': code });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: {
        fields: [
          { path: 'delivery', code: 'format' },
          { path: 'sort', code: 'one-of' },
        ],
      },
    });
  });
});
