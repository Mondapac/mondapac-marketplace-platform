import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { LIVE_POPUP_VERSION } from '../src/modules/engagement/application/ports/live-popup';
import { POPUP_COUNT_REPOSITORY } from '../src/modules/engagement/application/ports/popup-count.repository';
import {
  FakeLivePopup,
  InMemoryPopupCounts,
} from '../src/modules/engagement/application/testing/in-memory-popup-counts';
import { ViewPopupStats } from '../src/modules/engagement/application/use-cases/view-popup-stats.use-case';
import { MAX_POPUP_VERSION_NO } from '../src/modules/engagement/domain/popup-count';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { MAX_VERSIONS_PER_POPUP } from '../src/modules/storefront/domain/popups';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The popup counts over HTTP (popup upgrade PR 2.1). POST /engagement/popups with the real guards,
// controller and use case (the count store and storefront's live popup in memory): 204 with
// `no-store`, no session or cookie is read and none is set, a popup version that is not live is
// skipped with the same answer, `Sec-GPC: 1` counts nothing, a closed body is checked with 400,
// nothing of the body is logged, and the route is on the checked-in anonymous list.
// GET /engagement/admin/popup-stats with the use case stubbed: the admin session, the query handed
// over as sent, the answer shape, `no-store` and the status of each refusal; then with the real
// use case: an admin holding `storefront.popup.read` reads the stored counts, an admin without it
// gets 403, no admin session (none, or a customer's cookie) gets 401.

const START = Temporal.Instant.from('2026-12-23T09:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EID = id<'StorefrontPopup'>(0xd1);
const FREE = id<'StorefrontPopup'>(0xd2);
const ADMIN = id<'Account'>(0xa001);
const PATH = '/engagement/popups';
const STATS = '/engagement/admin/popup-stats';
const day = (value: string) => Temporal.PlainDate.from(value);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const event = (overrides: Record<string, unknown> = {}) => ({
  popupId: EID,
  versionNo: 2,
  device: 'phone',
  type: 'shown',
  ...overrides,
});

// Engagement may not import storefront's rule, so it holds a copy of the number.
it('counts every version number a popup can have', () => {
  expect(MAX_POPUP_VERSION_NO).toBe(MAX_VERSIONS_PER_POPUP);
});

describe('popup counts over HTTP', () => {
  let app: NestExpressApplication | undefined;
  let logLines: LogLine[];
  let counts: InMemoryPopupCounts;
  let live: FakeLivePopup;
  const http = () => request(app!.getHttpServer());

  async function boot(code: string) {
    ({ app, logLines } = await createTestApp({
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(POPUP_COUNT_REPOSITORY)
          .useValue(counts)
          .overrideProvider(LIVE_POPUP_VERSION)
          .useValue(live),
    }));
    live.serve(code, EID, 2);
  }

  beforeEach(() => {
    fakes.reset();
    counts = new InMemoryPopupCounts();
    live = new FakeLivePopup();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const base = { 'x-market-id': code };
    const rows = () => [...counts.rows.values()];
    const post = (body: object, headers: Record<string, string> = {}) =>
      http()
        .post(PATH)
        .set({ ...base, ...headers })
        .send(body);

    it('counts the event and answers 204, no-store, with no cookie set or read', async () => {
      await boot(code);
      for (const type of ['shown', 'used']) {
        const response = await post(event({ type }), {
          cookie: `__Host-session-customer-${code}=abc`,
          'user-agent': 'Probe/1.0',
          'x-forwarded-for': '203.0.113.9',
        });
        expect(response.status).toBe(204);
        expect(response.text).toBe('');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();
      }
      expect(rows()).toEqual([
        {
          marketId: code,
          popupId: EID,
          day: '2026-12-23',
          device: 'phone',
          shown: 1,
          used: 1,
          closed: 0,
          updatedAt: START,
        },
      ]);
    });

    it('answers the same 204 for a version that is not live, and counts nothing for it', async () => {
      await boot(code);
      for (const over of [{ versionNo: 1 }, { popupId: FREE }]) {
        const response = await post(event(over));
        expect(response.status).toBe(204);
        expect(response.text).toBe('');
      }
      expect(rows()).toEqual([]);
    });

    it('counts nothing with Sec-GPC: 1', async () => {
      await boot(code);
      expect((await post(event(), { 'sec-gpc': '1' })).status).toBe(204);
      expect(rows()).toEqual([]);
      expect(live.asked).toEqual([]);
    });

    it('answers 400 for a malformed body, naming keys never values', async () => {
      await boot(code);
      const unknownKey = await post(event({ pageId: 'secret-value' }));
      expect(unknownKey.status).toBe(400);
      expect(unknownKey.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(unknownKey.body)).not.toContain('secret-value');

      const device = await post(event({ device: 'secret-tv' }));
      expect(device.body).toMatchObject({
        statusCode: 400,
        details: { fields: [{ path: 'device', code: 'one-of' }] },
      });
      expect(JSON.stringify(device.body)).not.toContain('secret-tv');

      for (const wrong of [event({ versionNo: 101 }), event({ popupId: 'x' }), {}, [event()]]) {
        expect((await post(wrong)).status).toBe(400);
      }
      const text = await http().post(PATH).set(base).set('content-type', 'text/plain').send('x');
      expect(text.status).toBe(415);
      expect(rows()).toEqual([]);
    });

    it('does not log the body or the popup id', async () => {
      await boot(code);
      await post(event(), { 'x-correlation-id': 'popups-log-abcd' }).expect(204);
      expect(JSON.stringify(logLines)).not.toContain(EID);
      expect(logLines.some((line) => line.msg === 'engagement.record-popup-event-route')).toBe(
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
    const entry = list.find((e) => e.name === 'engagement.record-popup-event');
    expect(entry).toMatchObject({ rule: 'anonymous' });
    expect(entry!.reason.length).toBeGreaterThan(40);
  });
});

describe.each(TEST_MARKETS)('popup stats route in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let next: unknown;
  let calls: unknown[];
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const clock = new FixedClock(START);

  /** With `real`, the real use case over counts in memory (its access rule over HTTP). */
  async function boot(real?: { readonly counts: InMemoryPopupCounts; readonly role?: string }) {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) => {
        const base = fakes.override(builder).overrideProvider(CLOCK).useValue(clock);
        return real === undefined
          ? base.overrideProvider(ViewPopupStats).useValue({
              execute: (_c: unknown, input: unknown) => {
                calls.push(input);
                return Promise.resolve(next);
              },
            })
          : base
              .overrideProvider(POPUP_COUNT_REPOSITORY)
              .useValue(real.counts)
              .overrideProvider(LIVE_POPUP_VERSION)
              .useValue(new FakeLivePopup());
      },
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'pu-seed-0001'), {});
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

  const zero = { shown: 0, used: 0, closed: 0 };

  beforeEach(() => {
    fakes.reset();
    calls = [];
    next = ok({
      from: day('2026-12-01'),
      to: day('2026-12-02'),
      popups: [
        {
          popupId: EID,
          shown: 8,
          used: 1,
          closed: 5,
          phone: { shown: 5, used: 1, closed: 3 },
          desktop: { shown: 3, used: 0, closed: 2 },
          days: [
            {
              day: day('2026-12-02'),
              shown: 8,
              used: 1,
              closed: 5,
              phone: { shown: 5, used: 1, closed: 3 },
              desktop: { shown: 3, used: 0, closed: 2 },
            },
          ],
        },
        { popupId: FREE, ...zero, phone: zero, desktop: zero, days: [] },
      ],
    });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers an admin with the counts per popup, screen class and day, no-store', async () => {
    await boot();
    const answer = await get(`?ids=${EID},${FREE}&from=2026-12-01&to=2026-12-02`, adminSession());
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { query: { ids: `${EID},${FREE}`, from: '2026-12-01', to: '2026-12-02' } },
    ]);
    expect(answer.body).toEqual({
      from: '2026-12-01',
      to: '2026-12-02',
      popups: [
        {
          popupId: EID,
          shown: 8,
          used: 1,
          closed: 5,
          phone: { shown: 5, used: 1, closed: 3 },
          desktop: { shown: 3, used: 0, closed: 2 },
          days: [
            {
              day: '2026-12-02',
              shown: 8,
              used: 1,
              closed: 5,
              phone: { shown: 5, used: 1, closed: 3 },
              desktop: { shown: 3, used: 0, closed: 2 },
            },
          ],
        },
        { popupId: FREE, ...zero, phone: zero, desktop: zero, days: [] },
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
    const answer = await get(`?ids=${EID}&from=2026-01-01&to=2026-12-31`, adminSession());
    expect(answer.status).toBe(status);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual(body);
  });

  describe('with the real use case and access rule', () => {
    const counts = () => {
      const store = new InMemoryPopupCounts();
      for (const type of ['shown', 'shown', 'closed'] as const) {
        void store.add(marketOf(), day('2026-12-02'), START, {
          popupId: EID,
          device: 'desktop',
          type,
        });
      }
      return store;
    };

    it('answers an admin holding storefront.popup.read with the stored counts', async () => {
      await boot({ counts: counts(), role: 'platform-administrator' });
      const answer = await get(`?ids=${EID},${FREE}&from=2026-12-01&to=2026-12-02`, adminSession());
      expect(answer.status).toBe(200);
      const desktop = { shown: 2, used: 0, closed: 1 };
      expect(answer.body).toEqual({
        from: '2026-12-01',
        to: '2026-12-02',
        popups: [
          {
            popupId: EID,
            ...desktop,
            phone: zero,
            desktop,
            days: [{ day: '2026-12-02', ...desktop, phone: zero, desktop }],
          },
          { popupId: FREE, ...zero, phone: zero, desktop: zero, days: [] },
        ],
      });
    });

    it('answers 403 access.denied to an admin without storefront.popup.read', async () => {
      await boot({ counts: counts() });
      const answer = await get(`?ids=${EID}&from=2026-12-01&to=2026-12-02`, adminSession());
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
        const answer = await get(`?ids=${EID}&from=2026-12-01&to=2026-12-02`, headers);
        expect(answer.status).toBe(401);
        expect(answer.body).toMatchObject({ code: 'access.unauthenticated' });
      }
    });
  });
});
