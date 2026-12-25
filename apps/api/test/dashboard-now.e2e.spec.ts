import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ViewAdminNow } from '../src/modules/dashboard/application/use-cases/view-admin-now.use-case';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// `GET dashboard/admin/now` over HTTP (dashboard v3, PR 2): the real guards and controller, a stub
// use case. It proves the body (money as strings, the stages in order, null without the key, an
// error with no numbers), `no-store` and the status of each refusal.

const START = Temporal.Instant.from('2026-11-22T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const NA = { value: 0, direction: 'flat', state: 'na' };

describe.each(TEST_MARKETS)('the admin "now" parts over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let next: unknown;
  const marketId = code as AccountState['marketId'];

  beforeAll(async () => {
    fakes.reset();
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(ViewAdminNow)
          .useValue({ execute: () => Promise.resolve(next) }),
    }));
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
  });
  afterAll(async () => {
    await app?.close();
  });

  const call = (cookie?: string) => {
    const got = request(app!.getHttpServer())
      .get('/dashboard/admin/now')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
    return cookie === undefined ? got : got.set({ cookie });
  };
  const signedIn = () => {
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
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: START,
      }),
      issued.tokenHash,
    );
    return `__Host-session-admin-${code}=${issued.token}`;
  };

  it('answers the parts, no-store, and refuses with the status of the code', async () => {
    const cookie = signedIn();
    const window = {
      timezone: 'Australia/Brisbane',
      until: START,
      today: { day: '2026-11-22', before: null },
      lastWeek: { day: '2026-11-15', before: START.subtract({ hours: 168 }) },
    };
    next = ok({
      generatedAt: START,
      todaySales: {
        status: 'ok',
        value: {
          window,
          currency: 'AUD',
          sales: { value: 12_345n, previous: 0n, change: NA, naReason: 'too-few-orders' },
        },
      },
      todayOrders: {
        status: 'ok',
        value: {
          window,
          orders: { value: 3, previous: 2, change: NA, naReason: 'too-few-orders' },
          firstTimeBuyers: { value: 1, previous: 0, change: NA, naReason: 'too-few-orders' },
        },
      },
      ordersInProgress: {
        status: 'ok',
        value: {
          countedAt: START,
          stages: {
            shipped: 5,
            'pickup-waiting': 1,
            ready: 3,
            'to-prepare': 2,
            'awaiting-acceptance': 0,
          },
        },
      },
    });
    const windowBody = {
      timezone: 'Australia/Brisbane',
      day: '2026-11-22',
      until: START.toString(),
      comparedDay: '2026-11-15',
      comparedUntil: '2026-11-15T01:00:00Z',
    };
    const answer = await call(cookie);
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual({
      generatedAt: START.toString(),
      todaySales: {
        status: 'ok',
        window: windowBody,
        sales: {
          value: { amountMinor: '12345', currency: 'AUD' },
          previous: { amountMinor: '0', currency: 'AUD' },
          change: NA,
          naReason: 'too-few-orders',
        },
      },
      todayOrders: {
        status: 'ok',
        window: windowBody,
        orders: { value: 3, previous: 2, change: NA, naReason: 'too-few-orders' },
        firstTimeBuyers: { value: 1, previous: 0, change: NA, naReason: 'too-few-orders' },
      },
      ordersInProgress: {
        status: 'ok',
        countedAt: START.toString(),
        stages: [
          { stage: 'awaiting-acceptance', orders: 0 },
          { stage: 'to-prepare', orders: 2 },
          { stage: 'ready', orders: 3 },
          { stage: 'pickup-waiting', orders: 1 },
          { stage: 'shipped', orders: 5 },
        ],
      },
    });

    next = ok({
      generatedAt: START,
      todaySales: null,
      todayOrders: { status: 'error' },
      ordersInProgress: { status: 'error' },
    });
    expect((await call(cookie)).body).toEqual({
      generatedAt: START.toString(),
      todaySales: null,
      todayOrders: { status: 'error' },
      ordersInProgress: { status: 'error' },
    });

    next = err({ code: 'access.denied' });
    expect((await call(cookie)).status).toBe(403);
    next = err({ code: 'access.unavailable' });
    expect((await call(cookie)).status).toBe(503);
    // The stub stands in for the gate, which refuses a caller without a session.
    next = err({ code: 'access.unauthenticated' });
    expect((await call()).status).toBe(401);
  });
});
