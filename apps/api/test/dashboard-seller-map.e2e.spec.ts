import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from '@nestjs/common';
import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { OpenMapPostcode } from '../src/modules/dashboard/application/use-cases/open-seller-map-postcode.use-case';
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

// The two seller map routes over HTTP (seller map PR 2, ADR-0074 decision 7): the real guards and
// controller on stub use cases. POST only, with the CSRF token, a closed body, `no-store` on every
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
  const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]));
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
    expect(calls).toEqual([{ period: '7d', activityId: null, postcode: 'ZZ19AA', page: 3 }]);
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
    [POSTCODE, { postcode: '4113', page: 0 }, 'page'],
    [POSTCODE, { postcode: '4113', page: '2' }, 'page'],
    [POSTCODE, { postcode: '4113', region: 'QLD' }, 'body'],
  ])('refuses %s with %j by its field alone', async (path, body, field) => {
    const answer = await post(path, body).expect(400);
    expect(answer.body).toMatchObject({ code: 'validation.failed' });
    const { fields } = (answer.body as { details: { fields: { path: string }[] } }).details;
    expect(fields.map((one) => one.path)).toEqual([field]);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([]);
    for (const text of [answer.text, logged()]) {
      expect(text).not.toContain('4113');
      expect(text).not.toContain('Canary');
    }
  });

  it.each([
    ['access.denied', 403],
    ['access.unavailable', 503],
    ['seller-map.not-available', 404],
  ])('answers %s with %i, never cached, on both routes', async (error, status) => {
    failure = error;
    for (const [path, body] of [
      [TOTALS, {}],
      [POSTCODE, { postcode: '4113' }],
    ] as const) {
      const answer = await post(path, body).expect(status);
      expect(answer.body).toMatchObject({ code: error });
      expect(answer.headers['cache-control']).toBe('no-store');
    }
    expect(calls).toHaveLength(2);
    expect(logged()).not.toContain('4113');
  });

  it.each([TOTALS, POSTCODE])(
    'is no GET, and asks %s for a session and the CSRF token',
    async (path) => {
      const body = { ...(path === POSTCODE ? { postcode: '4113' } : {}) };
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
