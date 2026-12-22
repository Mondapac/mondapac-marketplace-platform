import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { LIVE_SHOWCASE_IDS } from '../src/modules/engagement/application/ports/live-showcases';
import { SHOWCASE_COUNT_REPOSITORY } from '../src/modules/engagement/application/ports/showcase-count.repository';
import {
  FakeLiveShowcases,
  InMemoryShowcaseCounts,
} from '../src/modules/engagement/application/testing/in-memory-showcase-counts';
import { ViewShowcaseStats } from '../src/modules/engagement/application/use-cases/view-showcase-stats.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The showcase counts over HTTP (showcases phase 5). POST /engagement/showcases with the real
// guards, controller and use case (the count store and storefront's live showcases in memory):
// 204 with `no-store`, no session or cookie is read and none is set, a showcase that is not live
// is skipped with the same answer, `Sec-GPC: 1` counts nothing, closed bodies and the bounds are
// 400, nothing of the body is logged, and the route is on the checked-in anonymous list.
// GET /engagement/admin/showcase-stats with the use case stubbed: the admin session, the query
// handed over as sent, the answer shape, `no-store` and the status of each refusal; then with the
// real use case: an admin holding `storefront.showcase.read` reads the stored counts, an admin
// without it gets 403, no admin session (none, or a customer's cookie) gets 401.

const START = Temporal.Instant.from('2026-12-22T09:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const DEALS = id<'StorefrontShowcase'>(0xd1);
const BEST = id<'StorefrontShowcase'>(0xd2);
const PAUSED = id<'StorefrontShowcase'>(0xd3);
const ADMIN = id<'Account'>(0xa001);
const PATH = '/engagement/showcases';
const STATS = '/engagement/admin/showcase-stats';
const day = (value: string) => Temporal.PlainDate.from(value);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const event = (overrides: Record<string, unknown> = {}) => ({
  showcaseId: DEALS,
  type: 'impression',
  ...overrides,
});

describe('showcase counts over HTTP', () => {
  let app: NestExpressApplication | undefined;
  let logLines: LogLine[];
  let counts: InMemoryShowcaseCounts;
  let live: FakeLiveShowcases;
  const http = () => request(app!.getHttpServer());

  async function boot(code: string) {
    ({ app, logLines } = await createTestApp({
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(SHOWCASE_COUNT_REPOSITORY)
          .useValue(counts)
          .overrideProvider(LIVE_SHOWCASE_IDS)
          .useValue(live),
    }));
    live.serve(code, [DEALS, BEST]);
  }

  beforeEach(() => {
    fakes.reset();
    counts = new InMemoryShowcaseCounts();
    live = new FakeLiveShowcases();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const base = { 'x-market-id': code };
    const rows = () => [...counts.rows.values()];

    it('counts the events and answers 204, no-store, with no cookie set or read', async () => {
      await boot(code);
      const response = await http()
        .post(PATH)
        .set({
          ...base,
          cookie: `__Host-session-customer-${code}=abc`,
          'user-agent': 'Probe/1.0',
          'x-forwarded-for': '203.0.113.9',
        })
        .send({ events: [event(), event({ type: 'click' }), event({ showcaseId: BEST })] });

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(rows().map((row) => [row.showcaseId, row.impressions, row.clicks, row.day])).toEqual([
        [DEALS, 1, 1, '2026-12-22'],
        [BEST, 1, 0, '2026-12-22'],
      ]);
      expect(JSON.stringify(rows())).not.toMatch(/Probe|203\.0\.113|session|abc/);
    });

    it('answers the same 204 for a showcase that is not live, and counts nothing for it', async () => {
      await boot(code);
      const response = await http()
        .post(PATH)
        .set(base)
        .send({ events: [event({ showcaseId: PAUSED })] });
      expect(response.status).toBe(204);
      expect(rows()).toEqual([]);
    });

    it('counts nothing with Sec-GPC: 1', async () => {
      await boot(code);
      const response = await http()
        .post(PATH)
        .set({ ...base, 'sec-gpc': '1' })
        .send({ events: [event()] });
      expect(response.status).toBe(204);
      expect(rows()).toEqual([]);
      expect(live.asked).toEqual([]);
    });

    it('counts a cart add and a fallback impression, and refuses a fallback flag on a click', async () => {
      await boot(code);
      const counted = await http()
        .post(PATH)
        .set(base)
        .send({ events: [event({ fallback: true }), event({ type: 'cart-add' })] });
      expect(counted.status).toBe(204);
      expect(rows().map((row) => [row.impressions, row.fallbackImpressions, row.cartAdds])).toEqual(
        [[1, 1, 1]],
      );
      const refused = await http()
        .post(PATH)
        .set(base)
        .send({ events: [event({ type: 'click', fallback: true })] });
      expect(refused.body).toMatchObject({
        statusCode: 400,
        details: { fields: [{ path: 'events.0.fallback', code: 'impression-only' }] },
      });
    });

    it('answers 400 for a malformed body and its bounds, naming keys never values', async () => {
      await boot(code);
      const unknownKey = await http()
        .post(PATH)
        .set(base)
        .send({ events: [event()], pageId: 'secret-value' });
      expect(unknownKey.status).toBe(400);
      expect(unknownKey.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(unknownKey.body)).not.toContain('secret-value');

      const tooMany = await http()
        .post(PATH)
        .set(base)
        .send({ events: Array.from({ length: 17 }, () => event()) });
      expect(tooMany.body).toMatchObject({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'events', code: 'too-many' }] },
      });

      const nine = await http()
        .post(PATH)
        .set(base)
        .send({ events: Array.from({ length: 9 }, (_, n) => event({ showcaseId: id(0xe0 + n) })) });
      expect(nine.body).toMatchObject({
        details: { fields: [{ path: 'events', code: 'too-many-showcases' }] },
      });

      const text = await http().post(PATH).set(base).set('content-type', 'text/plain').send('x');
      expect(text.status).toBe(415);
      expect(rows()).toEqual([]);
    });

    it('does not log the body or a showcase id', async () => {
      await boot(code);
      await http()
        .post(PATH)
        .set({ ...base, 'x-correlation-id': 'showcases-log-abcd' })
        .send({ events: [event()] })
        .expect(204);
      const text = JSON.stringify(logLines);
      expect(text).not.toContain(DEALS);
      expect(logLines.some((line) => line.msg === 'engagement.record-showcase-events-route')).toBe(
        true,
      );
    });
  });

  it('is on the checked-in list of routes an anonymous caller may reach', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const list = require('./contracts/http-reachable-anonymous-system.json') as {
      name: string;
      rule: string;
      reason: string;
    }[];
    const entry = list.find((e) => e.name === 'engagement.record-showcase-events');
    expect(entry).toMatchObject({ rule: 'anonymous' });
    expect(entry!.reason.length).toBeGreaterThan(40);
  });
});

describe.each(TEST_MARKETS)('showcase stats route in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let next: unknown;
  let calls: unknown[];
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const clock = new FixedClock(START);

  /** With `real`, the real use case over counts in memory (its access rule over HTTP). */
  async function boot(real?: { readonly counts: InMemoryShowcaseCounts; readonly role?: string }) {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) => {
        const base = fakes.override(builder).overrideProvider(CLOCK).useValue(clock);
        return real === undefined
          ? base.overrideProvider(ViewShowcaseStats).useValue({
              execute: (_c: unknown, input: unknown) => {
                calls.push(input);
                return Promise.resolve(next);
              },
            })
          : base
              .overrideProvider(SHOWCASE_COUNT_REPOSITORY)
              .useValue(real.counts)
              .overrideProvider(LIVE_SHOWCASE_IDS)
              .useValue(new FakeLiveShowcases());
      },
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'sc-seed-0001'), {});
    const role =
      real?.role === undefined
        ? undefined
        : [...fakes.roles.values()].find(
            (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === real.role,
          );
    if (real?.role !== undefined && role === undefined) throw new Error('no such seed role');
    if (role !== undefined) {
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe101),
        marketId,
        accountId: ADMIN,
        roleId: role.id,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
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
  }

  function adminSession() {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const get = (query: string, headers: Record<string, string>) =>
    request(app!.getHttpServer())
      .get(`${STATS}${query}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });

  beforeEach(() => {
    fakes.reset();
    calls = [];
    next = ok({
      from: day('2026-12-01'),
      to: day('2026-12-02'),
      truncated: false,
      showcases: [
        {
          showcaseId: DEALS,
          impressions: 8,
          clicks: 1,
          cartAdds: 2,
          fallbackImpressions: 3,
          days: [
            {
              day: day('2026-12-01'),
              impressions: 3,
              clicks: 0,
              cartAdds: 0,
              fallbackImpressions: 3,
            },
            {
              day: day('2026-12-02'),
              impressions: 5,
              clicks: 1,
              cartAdds: 2,
              fallbackImpressions: 0,
            },
          ],
        },
        {
          showcaseId: BEST,
          impressions: 0,
          clicks: 0,
          cartAdds: 0,
          fallbackImpressions: 0,
          days: [],
        },
      ],
    });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers an admin with the counts per showcase and day, no-store', async () => {
    await boot();
    const answer = await get(`?ids=${DEALS},${BEST}&from=2026-12-01&to=2026-12-02`, adminSession());
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { query: { ids: `${DEALS},${BEST}`, from: '2026-12-01', to: '2026-12-02' } },
    ]);
    expect(answer.body).toEqual({
      from: '2026-12-01',
      to: '2026-12-02',
      truncated: false,
      showcases: [
        {
          showcaseId: DEALS,
          impressions: 8,
          clicks: 1,
          cartAdds: 2,
          fallbackImpressions: 3,
          days: [
            { day: '2026-12-01', impressions: 3, clicks: 0, cartAdds: 0, fallbackImpressions: 3 },
            { day: '2026-12-02', impressions: 5, clicks: 1, cartAdds: 2, fallbackImpressions: 0 },
          ],
        },
        {
          showcaseId: BEST,
          impressions: 0,
          clicks: 0,
          cartAdds: 0,
          fallbackImpressions: 0,
          days: [],
        },
      ],
    });
  });

  it.each([
    [err({ code: 'access.denied' }), 403, { statusCode: 403, code: 'access.denied' }],
    [
      err({ code: 'access.unauthenticated' }),
      401,
      { statusCode: 401, code: 'access.unauthenticated' },
    ],
    [
      err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'too-many' }] }),
      400,
      {
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'ids', code: 'too-many' }] },
      },
    ],
  ])('answers a refusal with its status, no-store (%#)', async (refusal, status, body) => {
    await boot();
    next = refusal;
    const answer = await get(`?ids=${DEALS}&from=2026-01-01&to=2026-12-31`, adminSession());
    expect(answer.status).toBe(status);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual(body);
  });

  describe('with the real use case and access rule', () => {
    const counts = () => {
      const store = new InMemoryShowcaseCounts();
      void store.increment(marketOf(), day('2026-12-02'), START, [
        { showcaseId: DEALS, impressions: 4, clicks: 1, cartAdds: 0, fallbackImpressions: 0 },
      ]);
      return store;
    };

    it('answers an admin holding storefront.showcase.read with the stored counts', async () => {
      await boot({ counts: counts(), role: 'platform-administrator' });
      const answer = await get(
        `?ids=${DEALS},${BEST}&from=2026-12-01&to=2026-12-02`,
        adminSession(),
      );
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({
        truncated: false,
        showcases: [
          { showcaseId: DEALS, impressions: 4, clicks: 1, cartAdds: 0, fallbackImpressions: 0 },
          {
            showcaseId: BEST,
            impressions: 0,
            clicks: 0,
            cartAdds: 0,
            fallbackImpressions: 0,
            days: [],
          },
        ],
      });
    });

    it('answers 403 access.denied to an admin without storefront.showcase.read', async () => {
      await boot({ counts: counts() });
      const answer = await get(`?ids=${DEALS}&from=2026-12-01&to=2026-12-02`, adminSession());
      expect(answer.status).toBe(403);
      expect(answer.body).toMatchObject({ code: 'access.denied' });
      expect(answer.headers['cache-control']).toBe('no-store');
    });

    it('answers 401 without an admin session, a customer session cookie included', async () => {
      await boot({ counts: counts(), role: 'platform-administrator' });
      const session = adminSession();
      for (const headers of <Record<string, string>[]>[
        {},
        { cookie: session.cookie.replace('session-admin', 'session-customer') },
      ]) {
        const answer = await get(`?ids=${DEALS}&from=2026-12-01&to=2026-12-02`, headers);
        expect(answer.status).toBe(401);
        expect(answer.body).toMatchObject({ code: 'access.unauthenticated' });
      }
    });
  });
});
