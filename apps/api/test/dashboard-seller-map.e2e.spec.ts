import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from '@nestjs/common';
import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ExportMapPostcodes } from '../src/modules/dashboard/application/use-cases/export-map-postcodes.use-case';
import { ExportMapSellers } from '../src/modules/dashboard/application/use-cases/export-map-sellers.use-case';
import { ListMapPostcodes } from '../src/modules/dashboard/application/use-cases/list-map-postcodes.use-case';
import { ListMapSellers } from '../src/modules/dashboard/application/use-cases/list-map-sellers.use-case';
import { OpenMapPostcode } from '../src/modules/dashboard/application/use-cases/open-seller-map-postcode.use-case';
import { ViewMapFilters } from '../src/modules/dashboard/application/use-cases/view-map-filters.use-case';
import { ViewSellerMapCoverage } from '../src/modules/dashboard/application/use-cases/view-seller-map-coverage.use-case';
import { ViewSellerMapTotals } from '../src/modules/dashboard/application/use-cases/view-seller-map-totals.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller map routes over HTTP (seller map PRs 2 and 4, ADR-0074 decision 7): the real guards and
// controllers on stub use cases. POST only, with the CSRF token, a closed body, `no-store` on every
// answer, and never a word of what was typed in a refusal or a log line. The bodies themselves are
// tested in src/modules/dashboard/application/seller-map.spec.ts.

const START = Temporal.Instant.from('2026-12-20T01:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const ACTIVITY = id(0xac);
const TOTALS = '/dashboard/admin/seller-map/totals';
const POSTCODE = '/dashboard/admin/seller-map/postcode';
const LIST = '/dashboard/admin/seller-map/sellers/list';
const EXPORT = '/dashboard/admin/seller-map/sellers/export';
const COVERAGE = '/dashboard/admin/seller-map/coverage';
const POSTCODES = '/dashboard/admin/seller-map/postcodes/list';
const POSTCODES_FILE = '/dashboard/admin/seller-map/postcodes/export';
const FILTERS = '/dashboard/admin/seller-map/filters';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('the seller map over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: unknown[];
  let actors: string[];
  let failure: string;
  let headers: Record<string, string>;
  let logs: jest.SpyInstance[];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const stub = {
      execute: (context: CallContext, input: unknown) => {
        actors.push(context.actor.kind);
        calls.push(input);
        return Promise.resolve(err({ code: failure }));
      },
    };
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(ViewSellerMapTotals)
          .useValue(stub)
          .overrideProvider(OpenMapPostcode)
          .useValue(stub)
          .overrideProvider(ViewMapFilters)
          .useValue(stub)
          .overrideProvider(ListMapSellers)
          .useValue(stub)
          .overrideProvider(ExportMapSellers)
          .useValue(stub)
          .overrideProvider(ViewSellerMapCoverage)
          .useValue(stub)
          .overrideProvider(ListMapPostcodes)
          .useValue(stub)
          .overrideProvider(ExportMapPostcodes)
          .useValue(stub),
    }));
  });
  afterAll(() => app.close());

  beforeEach(() => {
    fakes.reset();
    calls = [];
    actors = [];
    failure = 'access.denied';
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    const marketId = code as AccountState['marketId'];
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@Example.com', normalized: 'admin@example.com' },
      displayName: 'admin',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf102),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    headers = {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));
  /** Without the random request ids: one can hold the four digits of a postcode by chance. */
  const withoutIds = (text: string) =>
    text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, 'id');
  const logged = () =>
    withoutIds(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[])));
  const post = (path: string, body: object, over: Record<string, string> = {}) =>
    http()
      .post(path)
      .set({ ...headers, ...over })
      .send(body);

  it('reads the whole country for 30 days from an empty body', async () => {
    await post(TOTALS, {}).expect(403);
    expect(calls).toEqual([
      { period: '30d', activityId: null, scope: { region: null, area: null } },
    ]);
  });

  it('passes the scope, the days and the activity on', async () => {
    await post(TOTALS, {
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-10',
      region: 'QLD',
      area: 'greater-brisbane',
      activityId: ACTIVITY,
    }).expect(403);
    expect(calls).toEqual([
      {
        period: { from: '2026-12-01', to: '2026-12-10' },
        activityId: ACTIVITY,
        scope: { region: 'QLD', area: 'greater-brisbane' },
      },
    ]);
  });

  it('takes a typed postcode with spaces and small letters, and the page', async () => {
    await post(POSTCODE, { postcode: ' zz1 9aa ', page: 3, period: '7d' }).expect(403);
    expect(calls).toEqual([
      { period: '7d', activityId: null, at: { postcode: 'ZZ19AA' }, page: 3 },
    ]);
  });

  it('takes a seller in place of a postcode', async () => {
    await post(POSTCODE, { sellerId: ACTIVITY }).expect(403);
    expect(calls).toEqual([
      { period: '30d', activityId: null, at: { sellerId: ACTIVITY }, page: 1 },
    ]);
  });

  const NO_FILTER = {
    status: null,
    reason: null,
    region: null,
    area: null,
    selection: null,
    postcode: null,
  };

  it('splits the body of the Sellers list from the filters of the map', async () => {
    const list = { view: 'all', q: 'sho', activityId: ACTIVITY, sort: 'name', page: 2 };
    const map = { status: 'selling', region: 'QLD', postcode: ' 41 13 ', period: '7d' };
    const area = { areaCode: 'greater-brisbane' };
    await post(LIST, { ...list, ...area, map }).expect(403);
    await post(EXPORT, { format: 'csv', map: { selection: 'not-on-map' } }).expect(403);
    await post(LIST, {
      map: {
        status: 'not-selling',
        reason: 'paused',
        period: 'custom',
        from: '2026-12-01',
        to: '2026-12-10',
      },
    }).expect(403);
    expect(calls).toEqual([
      {
        filter: {
          status: 'selling',
          reason: null,
          region: 'QLD',
          area: 'greater-brisbane',
          selection: null,
          postcode: '4113',
        },
        period: '7d',
        list,
      },
      { filter: { ...NO_FILTER, selection: 'not-on-map' }, period: '30d', list: { format: 'csv' } },
      {
        filter: { ...NO_FILTER, status: 'not-selling', reason: 'paused' },
        period: { from: '2026-12-01', to: '2026-12-10' },
        list: {},
      },
    ]);
  });

  it.each([
    ['search.too-broad', 400],
    ['file.not-found', 404],
    ['sellers.unavailable', 503],
    ['batch.too-large', 413],
  ])('answers %s of the list and the file with %i, never cached', async (error, status) => {
    failure = error;
    for (const path of [LIST, EXPORT]) {
      const answer = await post(path, { map: { postcode: '4113' } }).expect(status);
      expect(answer.body).toMatchObject({ code: error });
      expect(answer.headers['cache-control']).toBe('no-store');
    }
    expect(logged()).not.toContain('4113');
  });

  it('reads coverage by area and activity, without a period', async () => {
    await post(COVERAGE, { region: 'QLD', area: 'greater-brisbane', activityId: ACTIVITY });
    await post(COVERAGE, { area: 'zz-central' });
    expect(calls).toEqual([
      { scope: { region: 'QLD', area: 'greater-brisbane' }, activityId: ACTIVITY },
      { scope: { region: null, area: 'zz-central' }, activityId: null },
    ]);
  });

  it('reads the filter, the sort and the page of the postcodes, and the ticked ones of the file', async () => {
    const area = { region: 'QLD', area: 'greater-brisbane' };
    const asks = { ...area, view: 'far', q: ' 41 1', band: 'far', council: 'z-1', period: '7d' };
    await post(POSTCODES, { ...asks, sort: 'distance', page: 2, paging: 'prev-next' }).expect(403);
    await post(POSTCODES_FILE, { area: 'x', format: 'xlsx', ids: ['4113'] }).expect(403);
    const sorted = { sort: 'distance', direction: 'desc' };
    const filter = { view: 'far', q: '411', band: 'far', council: 'z-1', activityId: null };
    expect(calls).toEqual([
      {
        scope: area,
        period: '7d',
        filter,
        ...sorted,
        query: { ...sorted, page: 2, pageSize: 25, paging: 'prev-next' },
      },
      {
        scope: { region: null, area: 'x' },
        period: '30d',
        filter: { view: 'all', q: null, band: null, council: null, activityId: null },
        sort: 'postcode',
        direction: 'asc',
        format: 'xlsx',
        postcodes: ['4113'],
      },
    ]);
    failure = 'batch.too-large';
    await post(POSTCODES_FILE, { area: 'x' }).expect(413);
  });

  it('answers the filters by GET, never cached', async () => {
    const answer = await http().get(FILTERS).set(headers).expect(403);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{}]);
  });

  it.each([
    [TOTALS, { period: 'year' }, 'period'],
    [TOTALS, { region: 'Queensland' }, 'region'],
    [TOTALS, { area: '../x' }, 'area'],
    [TOTALS, { activityId: 'meat' }, 'activityId'],
    [TOTALS, { '4113': 'Canary' }, 'body'],
    [TOTALS, [], 'body'],
    [POSTCODE, {}, 'postcode'],
    [POSTCODE, { postcode: 4113 }, 'postcode'],
    [POSTCODE, { postcode: 'Canary Street 4113' }, 'postcode'],
    [POSTCODE, { postcode: '4113', sellerId: ACTIVITY }, 'sellerId'],
    [POSTCODE, { sellerId: 'Canary' }, 'sellerId'],
    [POSTCODE, { postcode: '4113', page: 0 }, 'page'],
    [POSTCODE, { postcode: '4113', page: '2' }, 'page'],
    [POSTCODE, { postcode: '4113', region: 'QLD' }, 'body'],
    [LIST, {}, 'map'],
    [LIST, { map: '4113' }, 'map'],
    [LIST, { map: { '4113': 'Canary' } }, 'map'],
    [LIST, { map: { status: 'closed' } }, 'status'],
    [LIST, { map: { status: 'not-selling', reason: 'lazy' } }, 'reason'],
    [LIST, { map: { status: 'selling', reason: 'paused' } }, 'reason'],
    [LIST, { map: { region: 'Queensland' } }, 'region'],
    [LIST, { map: { selection: 'here' } }, 'selection'],
    [LIST, { map: { postcode: 'Canary Street 4113' } }, 'postcode'],
    [LIST, { map: { period: 'year' } }, 'period'],
    [EXPORT, { map: {}, areaCode: '../x' }, 'areaCode'],
    [COVERAGE, { period: '7d' }, 'body'],
    [COVERAGE, { area: 'x', activityId: 'meat' }, 'activityId'],
    [POSTCODES, { q: 'Canary Street 4113' }, 'q'],
    [POSTCODES, { view: 'near' }, 'view'],
    [POSTCODES, { band: 'Canary' }, 'band'],
    [POSTCODES, { council: 'Canary 4113' }, 'council'],
    [POSTCODES, { sort: 'name' }, 'sort'],
    [POSTCODES, { page: 0 }, 'page'],
    [POSTCODES, { period: 'year' }, 'period'],
    [POSTCODES, { '4113': 1 }, 'body'],
    [POSTCODES, { ids: ['4113'] }, 'body'],
    [POSTCODES_FILE, { ids: '4113' }, 'ids'],
    [POSTCODES_FILE, { ids: [] }, 'ids'],
    [POSTCODES_FILE, { ids: ['Canary Street 4113'] }, 'ids'],
    [POSTCODES_FILE, { ids: Array.from({ length: 201 }, () => '4113') }, 'ids'],
    [POSTCODES_FILE, { format: 'pdf' }, 'format'],
  ])('refuses %s with %j by its field alone', async (path, body, field) => {
    const answer = await post(path, body).expect(400);
    expect(answer.body).toMatchObject({ code: 'validation.failed' });
    const { fields } = (answer.body as { details: { fields: { path: string }[] } }).details;
    expect(fields.map((one) => one.path)).toEqual([field]);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([]);
    for (const text of [withoutIds(answer.text), logged()]) {
      expect(text).not.toContain('4113');
      expect(text).not.toContain('Canary');
    }
  });

  it.each([
    ['access.denied', 403],
    ['access.unavailable', 503],
    ['seller-map.not-available', 404],
  ])('answers %s with %i, never cached, on every route', async (error, status) => {
    failure = error;
    for (const [path, body] of [
      [TOTALS, {}],
      [POSTCODE, { postcode: '4113' }],
      [LIST, { map: { postcode: '4113' } }],
      [EXPORT, { map: { postcode: '4113' } }],
      [COVERAGE, { area: 'x' }],
      [POSTCODES, { area: 'x', q: '4113' }],
      [POSTCODES_FILE, { area: 'x', ids: ['4113'] }],
    ] as const) {
      const answer = await post(path, body).expect(status);
      expect(answer.body).toMatchObject({ code: error });
      expect(answer.headers['cache-control']).toBe('no-store');
    }
    expect(calls).toHaveLength(7);
    expect(logged()).not.toContain('4113');
  });

  it.each([TOTALS, POSTCODE, LIST, EXPORT, COVERAGE, POSTCODES, POSTCODES_FILE])(
    'is no GET, and asks %s for a session and the CSRF token',
    async (path) => {
      const body =
        path === POSTCODE
          ? { postcode: '4113' }
          : path === LIST || path === EXPORT
            ? { map: {} }
            : {};
      await http().get(path).set(headers).expect(404);
      const noToken = await post(path, body, { 'x-csrf-token': '' }).expect(403);
      expect(noToken.body).toMatchObject({ code: 'request.csrf' });
      expect(calls).toEqual([]);
      // Without a session the actor is anonymous, whom the use case's own permission rule refuses.
      const noSession = await post(path, body, { cookie: '' }).expect(403);
      expect(noSession.headers['cache-control']).toBe('no-store');
      expect(actors).toEqual(['anonymous']);
    },
  );
});
