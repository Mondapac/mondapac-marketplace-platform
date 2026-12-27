import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { RedeemPoints } from '../src/modules/loyalty/application/use-cases/redeem-points.use-case';
import { SwitchRedemption } from '../src/modules/loyalty/application/use-cases/switch-redemption.use-case';
import { ViewMyEarning } from '../src/modules/loyalty/application/use-cases/view-my-earning.use-case';
import { ViewMyPoints } from '../src/modules/loyalty/application/use-cases/view-my-points.use-case';
import { ViewMyRedemption } from '../src/modules/loyalty/application/use-cases/view-my-redemption.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The buyer's points and the admin's stop switch over HTTP (marketing PR 6.3): the real guards and
// controllers; the use cases are stubs. They run in test/db/loyalty-redemptions.db-spec.ts.

const START = Temporal.Instant.from('2027-03-01T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;
const [REWARD, REDEMPTION, KEY, GOLD] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const SHOP = '01990000-0000-7000-8000-0000000005e1';

describe.each(TEST_MARKETS)("a buyer's points over HTTP in market %s", (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  const clock = new FixedClock(START);
  const marketId = code as AccountState['marketId'];
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  /** Who the last use case was called for. */
  let actor: string;
  const stub = (name: string) => ({
    execute: (context: CallContext, input: unknown) => {
      actor = context.actor.kind;
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });
  const USE_CASES = [
    ['mine', ViewMyPoints],
    ['earning', ViewMyEarning],
    ['redeem', RedeemPoints],
    ['one', ViewMyRedemption],
    ['switch', SwitchRedemption],
  ] as const;

  const signIn = (population: 'customer' | 'admin', accountId: Id<'Account'>) => {
    const email = `${population}@example.com`;
    fakes.seedAccount({
      id: accountId,
      marketId,
      population,
      email: { typed: email, normalized: email },
      displayName: population,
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
        id: uuid<'Session'>(population === 'admin' ? 0xf1 : 0xf2),
        marketId,
        accountId,
        population,
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  };
  let buyer: Record<string, string>;
  let admin: Record<string, string>;

  beforeEach(async () => {
    fakes.reset();
    calls = [];
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        USE_CASES.reduce(
          (b, [name, type]) => b.overrideProvider(type as never).useValue(stub(name)),
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock)),
        ),
    }));
    buyer = signIn('customer', uuid(0xa1));
    admin = { ...signIn('admin', uuid(0xa2)), ...panelHeaders(code, 'admin') };
  });
  afterAll(() => apps.close());

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    payload?: object,
    headers = buyer,
  ) => {
    const req = request(app!.getHttpServer())
      [method](`/loyalty/${path}`)
      .set({ 'x-market-id': code, ...headers });
    return payload === undefined ? req : req.send(payload);
  };
  const REDEEMED = {
    id: REDEMPTION,
    accountId: uuid(0xa1),
    requestKey: KEY,
    programVersion: 3,
    rewardId: REWARD,
    points: 600,
    currency: 'AUD',
    benefit: { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
    state: 'RETURNED',
    attempts: 1,
    sentAt: null,
    checkAt: null,
    madeId: null,
    refusal: 'ACCOUNT_CHECK',
    createdAt: START,
    settledAt: START,
  };
  /** Nothing of how it was made, of the checks or of the account. */
  const REDEEMED_SENT = {
    id: REDEMPTION,
    state: 'RETURNED',
    refusal: 'ACCOUNT_CHECK',
    points: 600,
    currency: 'AUD',
    benefit: { kind: 'COUPON', amountMinor: '500', minSpendMinor: '4000', days: 30 },
    createdAt: START.toString(),
  };

  const MISSION = {
    kind: 'SHOPS_IN_MONTH',
    points: 100,
    perMonth: null,
    shops: 3,
    done: 2,
    standing: 'OPEN',
  };

  it('shows the points and the rewards, with every field by name', async () => {
    next = ok({
      name: 'Mondapoint',
      pending: 30n,
      available: -5n,
      programVersion: 3,
      currency: 'AUD',
      rewards: [
        {
          reward: {
            id: REWARD,
            on: true,
            points: 900,
            perMonth: 1,
            perYear: null,
            benefit: { kind: 'PLAN', planId: GOLD, months: 1, freeDeliveriesPerMonth: null },
          },
          standing: 'NOT_ENOUGH_POINTS',
        },
      ],
      expiryMonths: 12,
      activities: { month: '2027-03-01', left: 170, ways: [MISSION] },
      redemptions: [REDEEMED],
      plans: [{ id: GOLD, names: { en: 'Gold' }, tone: 'gold' }],
    });
    const shown = await call('get', 'mine');
    expect([shown.status, shown.body]).toEqual([
      200,
      {
        name: 'Mondapoint',
        pending: '30',
        available: '-5',
        programVersion: 3,
        currency: 'AUD',
        rewards: [
          {
            id: REWARD,
            points: 900,
            perMonth: 1,
            perYear: null,
            benefit: { kind: 'PLAN', planId: GOLD, months: 1, freeDeliveriesPerMonth: null },
            standing: 'NOT_ENOUGH_POINTS',
          },
        ],
        expiryMonths: 12,
        activities: { month: '2027-03-01', left: 170, ways: [MISSION] },
        redemptions: [REDEEMED_SENT],
        plans: [{ id: GOLD, names: { en: 'Gold' }, tone: 'gold' }],
      },
    ]);
    expect(shown.headers['cache-control']).toBe('no-store');
  });

  it('shows what a purchase gives, or that it cannot say', async () => {
    next = ok({
      name: 'Mondapoint',
      currency: 'AUD',
      divisor: 10_000n,
      rates: [{ fromMinor: 0n, rate: 150 }],
      shops: [{ sellerId: SHOP, perMajor: 2, productIds: null }],
    });
    const shown = await call('get', `mine/earning?shops=${SHOP}`);
    expect([shown.status, shown.body]).toEqual([
      200,
      {
        name: 'Mondapoint',
        currency: 'AUD',
        divisor: '10000',
        rates: [{ fromMinor: '0', rate: 150 }],
        shops: [{ sellerId: SHOP, perMajor: 2, productIds: null }],
      },
    ]);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ name: 'earning', input: { shops: SHOP } }]);
    expect((await call('get', 'mine/earning?shop=x')).status).toBe(400);
    next = err({ code: 'loyalty.unavailable' });
    expect((await call('get', 'mine/earning')).status).toBe(503);
  });

  it('redeems and shows how it went', async () => {
    next = ok(REDEEMED);
    const body = { rewardId: REWARD, programVersion: 3, requestKey: KEY };
    const taken = await call('post', 'redemptions', body);
    expect([taken.status, taken.body]).toEqual([200, REDEEMED_SENT]);
    const seen = await call('get', `redemptions/${REDEMPTION}`);
    expect([seen.status, seen.body]).toEqual([200, REDEEMED_SENT]);
    expect(calls).toEqual([
      { name: 'redeem', input: body },
      { name: 'one', input: { redemptionId: REDEMPTION } },
    ]);
  });

  it('refuses visitors, staff, a request without the token and what is not declared', async () => {
    const body = { rewardId: REWARD, programVersion: 3, requestKey: KEY };
    expect((await call('post', 'redemptions', body, { cookie: buyer.cookie! })).status).toBe(403);
    expect((await call('post', 'redemptions', { ...body, accountId: GOLD })).body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
    // Without a buyer's own session the use case gets no buyer, and refuses.
    next = err({ code: 'access.unauthenticated' });
    const strangers: Record<string, string>[] = [{}, { cookie: admin.cookie! }];
    for (const headers of strangers) {
      expect((await call('get', 'mine', undefined, headers)).status).toBe(401);
      expect(actor).toBe('anonymous');
    }

    const limit = 'MONTH';
    for (const [status, error, details] of [
      [404, { code: 'loyalty.disabled' }, undefined],
      [404, { code: 'loyalty.redemption-not-found' }, undefined],
      [409, { code: 'loyalty.redemption-stopped' }, undefined],
      [409, { code: 'loyalty.reward-not-available' }, undefined],
      [409, { code: 'loyalty.limit-reached', limit }, { limit }],
      [409, { code: 'loyalty.not-enough-points' }, undefined],
      [409, { code: 'idempotency.key-reused' }, undefined],
      [429, { code: 'loyalty.too-many-redemptions' }, undefined],
    ] as const) {
      next = err(error);
      const refused = await call('post', 'redemptions', body);
      expect([refused.status, refused.body]).toEqual([
        status,
        { statusCode: status, code: error.code, ...(details && { details }) },
      ]);
    }
  });

  it('lets an admin stop it, and no buyer', async () => {
    next = ok({ version: 1, on: false });
    const body = { on: false, expectedVersion: 0 };
    const stopped = await call('put', 'admin/program/redemption', body, admin);
    expect([stopped.status, stopped.body]).toEqual([200, { version: 1, on: false }]);
    expect(calls).toEqual([{ name: 'switch', input: body }]);
    expect((await call('put', 'admin/program/redemption', body)).status).not.toBe(200);
    expect(calls).toHaveLength(1);
  });
});
