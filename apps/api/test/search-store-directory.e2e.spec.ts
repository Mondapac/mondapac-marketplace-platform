import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ListMyStoreDirectory } from '../src/modules/search/application/use-cases/my-store-directory.use-case';
import { ListStoreDirectory } from '../src/modules/search/application/use-cases/store-directory.use-case';
import type { DirectoryPage } from '../src/modules/search/domain/store-directory';
import { CLOCK } from '../src/platform/clock/clock.module';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /search/stores/directory over HTTP (storefront sellers page filters, phases 1 and 3): the real
// guards, rate limiter and controller with a stubbed use case. Proves anonymous access, the
// Market, the strict query string, the JSON allow-list (money as strings, no first-approval
// instant), `no-store` and each refusal's status. The use case has its own spec. Both Market
// fixtures (AU and the synthetic ZZ).

const directoryPageOf = (currency: string): DirectoryPage => ({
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
    openNow: null,
  },
});

describe.each(TEST_MARKETS)('store directory over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const pageOf = () => directoryPageOf(currency);

  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let next: unknown;
  let calls: { actor: string; market: string; input: unknown }[];
  const get = (query: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(`/search/stores/directory${query}`)
      .set({ 'x-market-id': code, ...headers });

  // The first start of a file also loads the application's code, so the hook has the time CI gives.
  beforeEach(async () => {
    calls = [];
    next = ok(pageOf());
    ({ app } = await apps.get('stubbed', {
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
  }, 30_000);
  afterAll(() => apps.close());

  it('answers a visitor with no session, in the request Market, with the allow-listed JSON', async () => {
    const response = await get(
      '?q=ali%20but&type=butcher,grocery&cert=halal&delivery=pickup&min=le-3000&new=1&rating=4&free=1&offers=1&open=1&sort=newest&page=2&pageSize=24',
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
          q: 'ali but',
          type: 'butcher,grocery',
          cert: 'halal',
          delivery: 'pickup',
          min: 'le-3000',
          new: '1',
          rating: '4',
          free: '1',
          offers: '1',
          open: '1',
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
    expect(body.facets).not.toHaveProperty('following');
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
        openNow: null,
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
    ['an unknown parameter', '?colour=red', 'colour'],
    ['the personal filter, which is not public', '?following=1', 'following'],
    ['a repeated text', '?q=a&q=b', 'q'],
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
  const apps = new SharedTestApps();
  beforeEach(async () => {
    ({ app } = await apps.get('real', {}));
  }, 30_000);
  afterAll(() => apps.close());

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

// GET /search/stores/directory/me: the same list with what the signed-in customer follows. The
// real guards decide the customer from the session cookie; the use case is stubbed.
describe.each(TEST_MARKETS)("the customer's own store directory in market %s", (code) => {
  const START = Temporal.Instant.from('2026-12-22T10:00:00Z');
  const id = <T extends string>(n: number): Id<T> => {
    const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value;
  };
  const ACCOUNT = id<'Account'>(0xa101);
  const fakes = new IdentityFakes();
  const PATH = '/search/stores/directory/me';
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let next: unknown;
  let calls: { actor: unknown; input: unknown }[];

  const boot = async (stubbed: boolean) => {
    ({ app } = await apps.get(stubbed ? 'stubbed' : 'real', {
      override: (builder) => {
        const base = fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START));
        return stubbed
          ? base.overrideProvider(ListMyStoreDirectory).useValue({
              execute: (context: { actor: unknown }, input: unknown) => {
                calls.push({ actor: context.actor, input });
                return Promise.resolve(next);
              },
            })
          : base;
      },
    }));
  };
  const cookieOf = (): string => {
    const marketId = code as AccountState['marketId'];
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'customer',
      email: { typed: 'Shopper@Example.com', normalized: 'shopper@example.com' },
      displayName: null,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = new RandomSessionTokens().issue();
    void fakes.sessionRepository.add(
      { marketId, tenantId: 'default' } as never,
      openSession({
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ACCOUNT,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: START,
      }),
      issued.tokenHash,
    );
    return `__Host-session-customer-${code}=${issued.token}`;
  };
  const get = (query: string, cookie?: string) =>
    request(app.getHttpServer())
      .get(`${PATH}${query}`)
      .set({ 'x-market-id': code, ...(cookie === undefined ? {} : { cookie }) });

  beforeEach(() => {
    fakes.reset();
    calls = [];
    const page = directoryPageOf(code === 'AU' ? 'AUD' : 'JPY');
    next = ok({ ...page, facets: { ...page.facets, following: 1 } });
  });
  afterAll(() => apps.close());

  it('answers 401 without a session, not cacheable', async () => {
    await boot(false);
    const response = await get('?following=1');
    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body).toMatchObject({ code: 'access.unauthenticated' });
  });

  it('takes the customer from the session and answers private, no-store with the count', async () => {
    await boot(true);
    const response = await get('?following=1&q=ali', cookieOf());
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.actor).toMatchObject({ population: 'customer', accountId: ACCOUNT });
    expect(calls[0]!.input).toEqual({ following: '1', q: 'ali' });
    expect((response.body as { facets: { following: number } }).facets.following).toBe(1);
  });

  it('answers null when the count cannot be told, 503 without the follows, 400 for an account id', async () => {
    await boot(true);
    const cookie = cookieOf();
    next = ok(directoryPageOf('AUD'));
    const untold = await get('', cookie);
    expect((untold.body as { facets: { following: unknown } }).facets.following).toBeNull();
    next = err({ code: 'search.unavailable' });
    expect((await get('?following=1', cookie)).status).toBe(503);
    const foreign = await get(`?accountId=${ACCOUNT}`, cookie);
    expect(foreign.status).toBe(400);
    expect(calls).toHaveLength(2);
  });
});
