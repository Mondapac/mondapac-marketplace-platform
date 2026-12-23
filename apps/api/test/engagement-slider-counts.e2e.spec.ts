import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { LIVE_SLIDE_IDS } from '../src/modules/engagement/application/ports/live-slides';
import { SLIDER_COUNT_REPOSITORY } from '../src/modules/engagement/application/ports/slider-count.repository';
import {
  FakeLiveSlides,
  InMemorySliderCounts,
} from '../src/modules/engagement/application/testing/in-memory-slider-counts';
import { ViewSliderStats } from '../src/modules/engagement/application/use-cases/view-slider-stats.use-case';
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

// The slider counts over HTTP (slider PR 4.1). POST /engagement/sliders with the real guards,
// controller and use case (the count store and storefront's live slides in memory): 204 with
// `no-store`, no session or cookie is read and none is set, a slide that is not on the site is
// skipped with the same answer, `Sec-GPC: 1` counts nothing, closed bodies and the bounds are 400,
// nothing of the body is logged, and the route is on the checked-in anonymous list.
// GET /engagement/admin/slider-stats with the use case stubbed: the admin session, the query handed
// over as sent, the answer shape, `no-store` and the status of each refusal; then with the real
// use case: an admin holding `storefront.slide.read` reads the stored counts, an admin without it
// gets 403, no admin session (none, or a customer's cookie) gets 401.

const START = Temporal.Instant.from('2026-12-23T09:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const HOME = id<'StorefrontSlider'>(0xd1);
const CAMPAIGN = id<'StorefrontSlider'>(0xd2);
const BBQ = id<'StorefrontSlide'>(0xa1);
const SPICE = id<'StorefrontSlide'>(0xa2);
const OFF = id<'StorefrontSlide'>(0xa3);
const ADMIN = id<'Account'>(0xa001);
const PATH = '/engagement/sliders';
const STATS = '/engagement/admin/slider-stats';
const day = (value: string) => Temporal.PlainDate.from(value);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const event = (overrides: Record<string, unknown> = {}) => ({
  sliderId: HOME,
  slideId: BBQ,
  type: 'impression',
  ...overrides,
});

describe('slider counts over HTTP', () => {
  let app: NestExpressApplication | undefined;
  let logLines: LogLine[];
  let counts: InMemorySliderCounts;
  let live: FakeLiveSlides;
  const http = () => request(app!.getHttpServer());

  async function boot(code: string) {
    ({ app, logLines } = await createTestApp({
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(SLIDER_COUNT_REPOSITORY)
          .useValue(counts)
          .overrideProvider(LIVE_SLIDE_IDS)
          .useValue(live),
    }));
    live.serve(code, HOME, [BBQ, SPICE]);
  }

  beforeEach(() => {
    fakes.reset();
    counts = new InMemorySliderCounts();
    live = new FakeLiveSlides();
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
        .send({
          device: 'phone',
          events: [event(), event({ type: 'click' }), event({ slideId: SPICE })],
        });

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(
        rows().map((row) => [row.slideId, row.device, row.impressions, row.clicks, row.day]),
      ).toEqual([
        [BBQ, 'phone', 1, 1, '2026-12-23'],
        [SPICE, 'phone', 1, 0, '2026-12-23'],
      ]);
      expect(JSON.stringify(rows())).not.toMatch(/Probe|203\.0\.113|session|abc/);
    });

    it('answers the same 204 for a slide that is not on the site, and counts nothing for it', async () => {
      await boot(code);
      for (const events of [[event({ slideId: OFF })], [event({ sliderId: CAMPAIGN })]]) {
        const response = await http().post(PATH).set(base).send({ device: 'desktop', events });
        expect(response.status).toBe(204);
      }
      expect(rows()).toEqual([]);
    });

    it('counts nothing with Sec-GPC: 1', async () => {
      await boot(code);
      const response = await http()
        .post(PATH)
        .set({ ...base, 'sec-gpc': '1' })
        .send({ device: 'desktop', events: [event()] });
      expect(response.status).toBe(204);
      expect(rows()).toEqual([]);
      expect(live.asked).toEqual([]);
    });

    it('answers 400 for a malformed body and its bounds, naming keys never values', async () => {
      await boot(code);
      const unknownKey = await http()
        .post(PATH)
        .set(base)
        .send({ device: 'phone', events: [event()], pageId: 'secret-value' });
      expect(unknownKey.status).toBe(400);
      expect(unknownKey.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(unknownKey.body)).not.toContain('secret-value');

      const device = await http()
        .post(PATH)
        .set(base)
        .send({ device: 'secret-tv', events: [event()] });
      expect(device.body).toMatchObject({
        statusCode: 400,
        details: { fields: [{ path: 'device', code: 'one-of' }] },
      });
      expect(JSON.stringify(device.body)).not.toContain('secret-tv');

      const tooMany = await http()
        .post(PATH)
        .set(base)
        .send({ device: 'phone', events: Array.from({ length: 33 }, () => event()) });
      expect(tooMany.body).toMatchObject({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'events', code: 'too-many' }] },
      });

      const seven = await http()
        .post(PATH)
        .set(base)
        .send({
          device: 'phone',
          events: Array.from({ length: 7 }, (_, n) => event({ sliderId: id(0xe0 + n) })),
        });
      expect(seven.body).toMatchObject({
        details: { fields: [{ path: 'events', code: 'too-many-sliders' }] },
      });

      const text = await http().post(PATH).set(base).set('content-type', 'text/plain').send('x');
      expect(text.status).toBe(415);
      expect(rows()).toEqual([]);
    });

    it('does not log the body, a slider id or a slide id', async () => {
      await boot(code);
      await http()
        .post(PATH)
        .set({ ...base, 'x-correlation-id': 'sliders-log-abcd' })
        .send({ device: 'phone', events: [event()] })
        .expect(204);
      const text = JSON.stringify(logLines);
      expect(text).not.toContain(HOME);
      expect(text).not.toContain(BBQ);
      expect(logLines.some((line) => line.msg === 'engagement.record-slider-events-route')).toBe(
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
    const entry = list.find((e) => e.name === 'engagement.record-slider-events');
    expect(entry).toMatchObject({ rule: 'anonymous' });
    expect(entry!.reason.length).toBeGreaterThan(40);
  });
});

describe.each(TEST_MARKETS)('slider stats route in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let next: unknown;
  let calls: unknown[];
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const clock = new FixedClock(START);

  /** With `real`, the real use case over counts in memory (its access rule over HTTP). */
  async function boot(real?: { readonly counts: InMemorySliderCounts; readonly role?: string }) {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) => {
        const base = fakes.override(builder).overrideProvider(CLOCK).useValue(clock);
        return real === undefined
          ? base.overrideProvider(ViewSliderStats).useValue({
              execute: (_c: unknown, input: unknown) => {
                calls.push(input);
                return Promise.resolve(next);
              },
            })
          : base
              .overrideProvider(SLIDER_COUNT_REPOSITORY)
              .useValue(real.counts)
              .overrideProvider(LIVE_SLIDE_IDS)
              .useValue(new FakeLiveSlides());
      },
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'sl-seed-0001'), {});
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

  const zero = { impressions: 0, clicks: 0 };

  beforeEach(() => {
    fakes.reset();
    calls = [];
    next = ok({
      from: day('2026-12-01'),
      to: day('2026-12-02'),
      truncated: false,
      sliders: [
        {
          sliderId: HOME,
          impressions: 8,
          clicks: 1,
          phone: { impressions: 5, clicks: 1 },
          desktop: { impressions: 3, clicks: 0 },
          slides: [
            {
              slideId: BBQ,
              impressions: 8,
              clicks: 1,
              phone: { impressions: 5, clicks: 1 },
              desktop: { impressions: 3, clicks: 0 },
            },
          ],
          days: [
            { day: day('2026-12-01'), impressions: 3, clicks: 0 },
            { day: day('2026-12-02'), impressions: 5, clicks: 1 },
          ],
        },
        { sliderId: CAMPAIGN, ...zero, phone: zero, desktop: zero, slides: [], days: [] },
      ],
    });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers an admin with the counts per slider, slide, screen class and day, no-store', async () => {
    await boot();
    const answer = await get(
      `?ids=${HOME},${CAMPAIGN}&from=2026-12-01&to=2026-12-02`,
      adminSession(),
    );
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { query: { ids: `${HOME},${CAMPAIGN}`, from: '2026-12-01', to: '2026-12-02' } },
    ]);
    expect(answer.body).toEqual({
      from: '2026-12-01',
      to: '2026-12-02',
      truncated: false,
      sliders: [
        {
          sliderId: HOME,
          impressions: 8,
          clicks: 1,
          phone: { impressions: 5, clicks: 1 },
          desktop: { impressions: 3, clicks: 0 },
          slides: [
            {
              slideId: BBQ,
              impressions: 8,
              clicks: 1,
              phone: { impressions: 5, clicks: 1 },
              desktop: { impressions: 3, clicks: 0 },
            },
          ],
          days: [
            { day: '2026-12-01', impressions: 3, clicks: 0 },
            { day: '2026-12-02', impressions: 5, clicks: 1 },
          ],
        },
        { sliderId: CAMPAIGN, ...zero, phone: zero, desktop: zero, slides: [], days: [] },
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
    const answer = await get(`?ids=${HOME}&from=2026-01-01&to=2026-12-31`, adminSession());
    expect(answer.status).toBe(status);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual(body);
  });

  describe('with the real use case and access rule', () => {
    const counts = () => {
      const store = new InMemorySliderCounts();
      void store.increment(marketOf(), day('2026-12-02'), 'desktop', START, [
        { sliderId: HOME, slideId: BBQ, impressions: 4, clicks: 1 },
      ]);
      return store;
    };

    it('answers an admin holding storefront.slide.read with the stored counts', async () => {
      await boot({ counts: counts(), role: 'platform-administrator' });
      const answer = await get(
        `?ids=${HOME},${CAMPAIGN}&from=2026-12-01&to=2026-12-02`,
        adminSession(),
      );
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({
        truncated: false,
        sliders: [
          {
            sliderId: HOME,
            impressions: 4,
            clicks: 1,
            phone: zero,
            desktop: { impressions: 4, clicks: 1 },
            slides: [{ slideId: BBQ, impressions: 4, clicks: 1 }],
            days: [{ day: '2026-12-02', impressions: 4, clicks: 1 }],
          },
          { sliderId: CAMPAIGN, ...zero, slides: [], days: [] },
        ],
      });
    });

    it('answers 403 access.denied to an admin without storefront.slide.read', async () => {
      await boot({ counts: counts() });
      const answer = await get(`?ids=${HOME}&from=2026-12-01&to=2026-12-02`, adminSession());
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
        const answer = await get(`?ids=${HOME}&from=2026-12-01&to=2026-12-02`, headers);
        expect(answer.status).toBe(401);
        expect(answer.body).toMatchObject({ code: 'access.unauthenticated' });
      }
    });
  });
});
