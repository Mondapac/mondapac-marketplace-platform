import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CancelProgramChange } from '../src/modules/loyalty/application/use-cases/cancel-program-change.use-case';
import { ListProgramVersions } from '../src/modules/loyalty/application/use-cases/list-program-versions.use-case';
import { PreviewProgram } from '../src/modules/loyalty/application/use-cases/preview-program.use-case';
import { PublishProgram } from '../src/modules/loyalty/application/use-cases/publish-program.use-case';
import { RenameProgram } from '../src/modules/loyalty/application/use-cases/rename-program.use-case';
import { ViewProgram } from '../src/modules/loyalty/application/use-cases/view-program.use-case';
import type { ProgramVersion } from '../src/modules/loyalty/domain/program-terms';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of the points program over HTTP (marketing plan PR 6.2): the real guards and
// controller; the use cases are stubs. They run in test/db/loyalty-program.db-spec.ts.

const START = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xa001);
const [GOLD, REWARD] = [id<'MembershipPlan'>(1), id<'LoyaltyReward'>(2)];
const PATH = '/loyalty/admin/program';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const ACTIVITIES = {
  ways: [{ kind: 'SHOPS_IN_MONTH' as const, on: true, points: 100, perMonth: null, shops: 3 }],
  monthCap: 200,
  monthBudget: 5000,
};
const VERSION: ProgramVersion = {
  version: 2,
  currency: 'AUD',
  effectiveFrom: START,
  rows: [{ fromMinor: 0n, on: true, base: 100, plans: new Map([[GOLD, 200]]) }],
  rewards: [
    {
      id: REWARD,
      on: true,
      points: 1000,
      perMonth: null,
      perYear: 2,
      benefit: { kind: 'PLAN', planId: GOLD, months: 1, freeDeliveriesPerMonth: 1 },
    },
  ],
  expiryMonths: 12,
  activities: ACTIVITIES,
  worse: false,
  publishedAt: START,
  publishedBy: ADMIN,
  cancelledAt: null,
};
const DRAFT = {
  rates: [{ fromMinor: '0', on: true, base: 100, plans: { [GOLD]: 200 } }],
  rewards: [
    {
      id: REWARD,
      kind: 'PLAN',
      on: true,
      points: 1000,
      perMonth: null,
      perYear: 2,
      planId: GOLD,
      months: 1,
      freeDeliveriesPerMonth: 1,
    },
  ],
  expiryMonths: 12,
  activities: ACTIVITIES,
};
const PUBLISHED = {
  ...DRAFT,
  version: 2,
  currency: 'AUD',
  worse: false,
  startsAt: START.toString(),
  publishedAt: START.toString(),
  cancelledAt: null,
};
const LOSSES = [
  { kind: 'RATE' as const, planId: GOLD, fromMinor: 15000n, before: 200, after: 100 },
  { kind: 'REWARD' as const, rewardId: REWARD, change: 'DEARER' as const },
  { kind: 'LIFE' as const, before: 12, after: 9 },
];
const LOSSES_SENT = [{ ...LOSSES[0], fromMinor: '15000' }, LOSSES[1], LOSSES[2]];

describe.each(TEST_MARKETS)('the points program over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  const clock = new FixedClock(START);
  const marketId = code as AccountState['marketId'];
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  let session: Record<string, string>;
  const stub = (name: string) => ({
    execute: (_context: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });
  const USE_CASES = [
    ['view', ViewProgram],
    ['versions', ListProgramVersions],
    ['preview', PreviewProgram],
    ['publish', PublishProgram],
    ['cancel', CancelProgramChange],
    ['name', RenameProgram],
  ] as const;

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
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@example.com', normalized: 'admin@example.com' },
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
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    session = {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  });
  afterAll(() => apps.close());

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    payload?: object,
    headers = session,
  ) => {
    const req = request(app!.getHttpServer())
      [method](`${PATH}${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  it('shows the program and its history, with every field by name', async () => {
    next = ok({
      current: VERSION,
      scheduled: { version: { ...VERSION, version: 3, worse: true }, losses: LOSSES },
      lastVersion: 3,
      name: { version: 1, name: 'Mondapoint', setAt: START, setBy: ADMIN },
      redemption: { version: 1, on: false },
      plans: [{ id: GOLD, name: 'Gold', programName: 'Club', published: true }],
      settings: {
        enabled: false,
        taxConfirmed: false,
        currency: 'AUD',
        timeZone: 'Australia/Sydney',
        maxRewardMinor: 2000n,
        maxReturnBps: 1000,
        lossNoticeOn: false,
        minDeliveryPoints: 300,
        minPlanMonthPoints: 200,
      },
      activitiesGiven: 40,
      earliestWorseStart: Temporal.PlainDate.from('2027-05-02'),
      noticeDays: 45,
    });
    const shown = await call('get', '');
    expect([shown.status, shown.body]).toEqual([
      200,
      {
        current: PUBLISHED,
        scheduled: { ...PUBLISHED, version: 3, worse: true, losses: LOSSES_SENT },
        lastVersion: 3,
        name: { version: 1, name: 'Mondapoint' },
        redemption: { version: 1, on: false },
        plans: [{ id: GOLD, name: 'Gold', programName: 'Club', published: true }],
        currency: 'AUD',
        timeZone: 'Australia/Sydney',
        limits: {
          maxRewardMinor: '2000',
          maxReturnBps: 1000,
          lossNoticeOn: false,
          minDeliveryPoints: 300,
          minPlanMonthPoints: 200,
        },
        activitiesGiven: 40,
        earliestWorseStart: '2027-05-02',
        noticeDays: 45,
        enabled: false,
        taxConfirmed: false,
      },
    ]);
    expect(shown.headers['cache-control']).toBe('no-store');

    next = ok({ items: [{ version: VERSION, publishedByName: 'Sara' }], next: 2 });
    const history = await call('get', '/versions?before=9');
    expect([history.status, history.body]).toEqual([
      200,
      { items: [{ ...PUBLISHED, publishedByName: 'Sara' }], next: 2 },
    ]);
    expect(calls.at(-1)).toEqual({ name: 'versions', input: { before: '9' } });
    expect((await call('get', '/versions?after=9')).status).toBe(400);
  });

  it('checks, publishes, cancels and names', async () => {
    next = ok({
      fields: [{ path: 'rates', code: 'return-too-high' }],
      losses: LOSSES,
      activityLosses: [{ kind: 'SHOPS_IN_MONTH', change: 'HARDER' }],
      unchanged: false,
      earliestStart: Temporal.PlainDate.from('2027-05-02'),
      cost: {
        rows: [{ fromMinor: 0n, baseMinor: 100n, plans: new Map([[GOLD, 200n]]) }],
        lowBps: 100,
        highBps: 200,
        activitiesMinor: 50n,
      },
      month: { salesMinor: 10n, lowMinor: 1n, highMinor: 2n },
    });
    const checked = await call('post', '/preview', DRAFT);
    expect([checked.status, checked.body]).toEqual([
      200,
      {
        fields: [{ path: 'rates', code: 'return-too-high' }],
        losses: LOSSES_SENT,
        activityLosses: [{ kind: 'SHOPS_IN_MONTH', change: 'HARDER' }],
        unchanged: false,
        earliestStart: '2027-05-02',
        cost: {
          rows: [{ fromMinor: '0', baseMinor: '100', plans: { [GOLD]: '200' } }],
          lowBps: 100,
          highBps: 200,
          activitiesMinor: '50',
        },
        month: { salesMinor: '10', lowMinor: '1', highMinor: '2' },
      },
    ]);

    next = ok(VERSION);
    const sent = { ...DRAFT, startsOn: '2027-05-02', expectedVersion: 1 };
    const published = await call('post', '/publish', sent);
    expect([published.status, published.body]).toEqual([200, PUBLISHED]);
    expect(calls.at(-1)).toEqual({ name: 'publish', input: sent });

    next = ok({ ...VERSION, cancelledAt: START });
    const cancelled = await call('post', '/cancel', { version: 2 });
    expect([cancelled.status, cancelled.body]).toEqual([
      200,
      { ...PUBLISHED, cancelledAt: START.toString() },
    ]);

    next = ok({ version: 2, name: 'Star points', setAt: START, setBy: ADMIN });
    const named = await call('put', '/name', { name: 'Star points', expectedVersion: 1 });
    expect([named.status, named.body]).toEqual([200, { version: 2, name: 'Star points' }]);
  });

  it('refuses what is not declared, a request without the token, and answers refusals', async () => {
    next = ok(VERSION);
    expect((await call('post', '/publish', { ...DRAFT, force: true })).body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'force', code: 'unknown-field' }] },
    });
    const { cookie } = session;
    expect((await call('post', '/cancel', { version: 2 }, { cookie: cookie! })).status).toBe(403);
    expect(calls).toEqual([]);

    const actionKey = 'loyalty.program.publish';
    const fields = [{ path: 'startsOn', code: 'notice' }];
    for (const [status, error, details] of [
      [403, { code: 'second-factor.required', actionKey }, { actionKey }],
      [400, { code: 'validation.failed', fields }, { fields }],
      [409, { code: 'loyalty.change-scheduled' }, undefined],
      [409, { code: 'loyalty.program-changed' }, undefined],
      [503, { code: 'loyalty.unavailable' }, undefined],
      [403, { code: 'access.denied' }, undefined],
    ] as const) {
      next = err(error);
      const refused = await call('post', '/publish', DRAFT);
      expect([refused.status, refused.body]).toEqual([
        status,
        { statusCode: status, code: error.code, ...(details && { details }) },
      ]);
    }
  });
});
