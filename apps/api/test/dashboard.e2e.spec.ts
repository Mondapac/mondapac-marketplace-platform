import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ViewAdminWorkQueue } from '../src/modules/dashboard/application/use-cases/view-admin-work-queue.use-case';
import { ViewAdminAhead } from '../src/modules/dashboard/application/use-cases/view-admin-ahead.use-case';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The dashboard's work-queue route (dashboards upgrade, phase 1) and `ahead` (dashboard plan PR 3)
// over HTTP: the real guards and controller, stub use cases. It proves the admin population, the body shape (an error queue has
// no count), `no-store` and the status of each refusal.

const START = Temporal.Instant.from('2026-11-22T01:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const CUSTOMER = id<'Account'>(0xa101);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('the admin work queue over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: unknown[];
  let actors: unknown[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];

  /** Stands in for both use cases: records the call and answers `next`. */
  const stub = {
    execute: (context: { actor: unknown }, input: unknown) => {
      calls.push(input);
      actors.push(context.actor);
      return Promise.resolve(next);
    },
  };

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ViewAdminWorkQueue)
          .useValue(stub)
          .overrideProvider(ViewAdminAhead)
          .useValue(stub),
    }));
    for (const [accountId, population, label] of [
      [CUSTOMER, 'customer', 'shopper'],
      [ADMIN, 'admin', 'admin'],
    ] as const) {
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: label,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
  }

  function sessionOf(population: 'customer' | 'admin') {
    const issued = tokens.issue();
    const n = population === 'customer' ? 1 : 2;
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'customer' ? CUSTOMER : ADMIN,
        population,
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return { cookie: `__Host-session-${population}-${code}=${issued.token}` };
  }

  const get = (headers: Record<string, string>, admin = true, route = 'work-queue') =>
    http()
      .get(`/dashboard/admin/${route}`)
      .set({ 'x-market-id': code, ...(admin ? panelHeaders(code, 'admin') : {}), ...headers });

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actors = [];
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers the queues, an error queue without a count, no-store', async () => {
    await boot();
    next = ok({
      panel: 'admin',
      generatedAt: START,
      queues: [
        {
          key: 'security.open-alerts',
          level: 'critical',
          status: 'ok',
          count: 3,
          overdue: 1,
          oldestAt: START.subtract({ hours: 2 }),
          countedAt: START,
        },
        { key: 'ordering.refunds-pending', level: 'today', status: 'error' },
        {
          key: 'catalog.offers-awaiting-review',
          level: 'today',
          status: 'ok',
          count: 0,
          overdue: 0,
          oldestAt: null,
          countedAt: START.subtract({ seconds: 30 }),
        },
      ],
    });
    const answer = await get(sessionOf('admin'));
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual({
      panel: 'admin',
      generatedAt: START.toString(),
      queues: [
        {
          key: 'security.open-alerts',
          level: 'critical',
          status: 'ok',
          count: 3,
          overdue: 1,
          oldestAt: START.subtract({ hours: 2 }).toString(),
          countedAt: START.toString(),
        },
        { key: 'ordering.refunds-pending', level: 'today', status: 'error' },
        {
          key: 'catalog.offers-awaiting-review',
          level: 'today',
          status: 'ok',
          count: 0,
          overdue: 0,
          oldestAt: null,
          countedAt: START.subtract({ seconds: 30 }).toString(),
        },
      ],
    });
    expect(calls).toEqual([{}]);
  });

  it('answers what is ahead, money as text, a section without its key null, no-store', async () => {
    await boot();
    next = ok({
      generatedAt: START,
      moneyToSellers: {
        status: 'ok',
        value: {
          currency: 'XTS',
          onItsWay: { amount: 9_007_199_254_740_993n, payouts: 2 },
          paid: { amount: 0n, payouts: 0 },
          paidSince: START.subtract({ hours: 168 }),
          nextRun: null,
        },
      },
      nextDays: null,
    });
    const answer = await get(sessionOf('admin'), true, 'ahead');
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual({
      generatedAt: START.toString(),
      moneyToSellers: {
        status: 'ok',
        onItsWay: { amount: { amountMinor: '9007199254740993', currency: 'XTS' }, payouts: 2 },
        nextRun: null,
        paid: { amount: { amountMinor: '0', currency: 'XTS' }, payouts: 0 },
        paidSince: START.subtract({ hours: 168 }).toString(),
      },
      nextDays: null,
    });
    expect(calls).toEqual([{}]);
  });

  it.each([
    ['work-queue', 'access.unauthenticated', 401],
    ['work-queue', 'access.denied', 403],
    ['work-queue', 'access.unavailable', 503],
    ['ahead', 'access.unauthenticated', 401],
    ['ahead', 'access.denied', 403],
    ['ahead', 'access.unavailable', 503],
  ])('%s answers %s with %i', async (route, refusal, status) => {
    await boot();
    next = err({ code: refusal });
    const answer = await get(sessionOf('admin'), true, route);
    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({ statusCode: status, code: refusal });
  });

  it("reads the admin's own session; a customer cookie is no admin session", async () => {
    await boot();
    next = ok({ panel: 'admin', generatedAt: START, queues: [] });
    expect((await get(sessionOf('admin'))).status).toBe(200);
    expect(actors[0]).toMatchObject({
      kind: 'authenticated',
      population: 'admin',
      accountId: ADMIN,
    });
    // The use case refuses the anonymous actor (stubbed here as its refusal).
    next = err({ code: 'access.unauthenticated' });
    expect((await get(sessionOf('customer'), false)).status).toBe(401);
    expect(actors[1]).toMatchObject({ kind: 'anonymous' });
  });
});
