import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CorrectPoints } from '../src/modules/loyalty/application/use-cases/correct-points.use-case';
import { ExportPointsMembers } from '../src/modules/loyalty/application/use-cases/export-points-members.use-case';
import { ListPointsMembers } from '../src/modules/loyalty/application/use-cases/list-points-members.use-case';
import { SetLiabilityAlert } from '../src/modules/loyalty/application/use-cases/set-liability-alert.use-case';
import { ViewPointsLiability } from '../src/modules/loyalty/application/use-cases/view-points-liability.use-case';
import { ViewPointsMember } from '../src/modules/loyalty/application/use-cases/view-points-member.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of the members of the points program over HTTP (marketing plan PR 6.6): the real guards
// and controller; the use cases are stubs. They run in test/db/loyalty-members.db-spec.ts.

const START = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <T extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<T>;
const [ADMIN, BUYER] = [id<'Account'>(0xa001), id<'Account'>(0xa002)];
const PATH = '/loyalty/admin';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const MEMBER = {
  accountId: BUYER,
  name: 'Amina',
  email: 'amina@example.test',
  available: -20n,
  pending: 40n,
  joinedAt: START,
  closedAt: null,
  lastChange: { kind: 'CORRECTION' as const, at: START },
  actions: ['view', 'correct'] as const,
};
const MEMBER_SENT = {
  ...MEMBER,
  available: '-20',
  pending: '40',
  joinedAt: START.toString(),
  lastChange: { kind: 'CORRECTION', at: START.toString() },
};
const CORRECTION = {
  id: id<'LoyaltyPointCorrection'>(1),
  accountId: BUYER,
  points: -20,
  reason: 'WRONG_POINTS' as const,
  note: 'twice',
  requestKey: id(2),
  month: '2027-03-01',
  by: ADMIN,
  systemRequestId: null,
  createdAt: START,
};

describe.each(TEST_MARKETS)('the members of the points program over HTTP in market %s', (code) => {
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
    ['list', ListPointsMembers],
    ['export', ExportPointsMembers],
    ['view', ViewPointsMember],
    ['correct', CorrectPoints],
    ['liability', ViewPointsLiability],
    ['alert', SetLiabilityAlert],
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

  it('lists the members, with whole points as strings and nothing cached', async () => {
    const rest = {
      page: 1,
      pageSize: 25,
      paging: 'pages',
      total: 1,
      hasNext: false,
      counts: { all: 1, usable: 0, waiting: 1, short: 1, closed: 0 },
      open: true,
      searchCapped: false,
      names: 'shown',
    };
    next = ok({ ...rest, items: [MEMBER] });
    const answer = await call('get', '/members?view=short&q=ami&minPoints=-50&page=1&pageSize=25');
    expect([answer.status, answer.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(answer.body).toEqual({ ...rest, items: [MEMBER_SENT] });
    expect(calls).toEqual([
      { name: 'list', input: { view: 'short', q: 'ami', minPoints: '-50', page: 1, pageSize: 25 } },
    ]);
    expect((await call('get', '/members?seller=1')).status).toBe(400);
  });

  it('shows one member with the ledger and what may be corrected', async () => {
    const limits = {
      maxPoints: 50000,
      buyerMonth: { limit: 2000, used: 20 },
      staffMonth: { limit: 20000, used: 20 },
    };
    next = ok({
      member: MEMBER,
      worthMinor: null,
      currency: 'AUD',
      open: true,
      names: 'shown',
      entries: [
        {
          seq: 3n,
          kind: 'CORRECTION',
          pendingDelta: 0n,
          availableDelta: -20n,
          pendingAfter: 40n,
          availableAfter: -20n,
          at: START,
          orderId: null,
          activity: null,
          reward: null,
          correction: CORRECTION,
          correctedByName: 'Admin',
        },
      ],
      next: 3n,
      limits,
    });
    const answer = await call('get', `/members/${BUYER}?before=9`);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      member: MEMBER_SENT,
      worthMinor: null,
      entries: [
        {
          seq: '3',
          availableDelta: '-20',
          correction: { points: -20, note: 'twice', byName: 'Admin' },
        },
      ],
      next: '3',
      limits,
    });
    expect(calls).toEqual([{ name: 'view', input: { accountId: BUYER, before: '9' } }]);
  });

  it('corrects points, or says that a second admin decides', async () => {
    const body = { points: -20, reason: 'WRONG_POINTS', note: 'twice', requestKey: id(2) };
    next = ok({ correction: CORRECTION, available: 80n, request: null });
    const done = await call('post', `/members/${BUYER}/corrections`, body);
    expect([done.status, done.body]).toEqual([
      200,
      { corrected: true, available: '80', request: null },
    ]);
    expect(calls).toEqual([{ name: 'correct', input: { ...body, accountId: BUYER } }]);
    const filed = { id: id(7), number: 12 };
    next = ok({ correction: null, available: 80n, request: filed });
    expect((await call('post', `/members/${BUYER}/corrections`, body)).body).toEqual({
      corrected: false,
      available: '80',
      request: filed,
    });
  });

  it('names the path’s buyer only: a body cannot name another', async () => {
    const answer = await call('post', `/members/${BUYER}/corrections`, { accountId: ADMIN });
    expect([answer.status, calls]).toEqual([400, []]);
  });

  it('needs the CSRF token to change anything', async () => {
    const cookie = { cookie: session.cookie! };
    for (const path of [`/members/${BUYER}/corrections`, '/members/export']) {
      expect((await call('post', path, {}, cookie)).status).toBe(403);
    }
    expect((await call('put', '/liability/alert', {}, cookie)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it.each([
    [{ code: 'loyalty.own-account' }, 409, undefined],
    [{ code: 'loyalty.not-enough-points' }, 409, undefined],
    [{ code: 'loyalty.correction-limit' }, 409, undefined],
    [{ code: 'loyalty.correction-waiting', number: 4 }, 409, { number: 4 }],
    [{ code: 'loyalty.member-not-found' }, 404, undefined],
    [{ code: 'loyalty.disabled' }, 404, undefined],
    [
      { code: 'second-factor.required', actionKey: 'loyalty.points.correct' },
      403,
      { actionKey: 'loyalty.points.correct' },
    ],
  ])('answers %j', async (error, status, details) => {
    next = err(error);
    const answer = await call('post', `/members/${BUYER}/corrections`, {});
    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({
      statusCode: status,
      code: error.code,
      ...(details && { details }),
    });
  });

  it('streams the export as an attachment', async () => {
    const chunks = (async function* () {
      yield await Promise.resolve('Member,Points\r\n');
      yield 'Amina,-20\r\n';
    })();
    const contentType = 'text/csv; charset=utf-8';
    next = ok({ filename: 'points-members-2027-03-01.csv', contentType, chunks });
    const answer = await call('post', '/members/export', { format: 'csv', rowIds: [BUYER] });
    expect(answer.status).toBe(200);
    expect(answer.text).toBe('Member,Points\r\nAmina,-20\r\n');
    expect(answer.headers).toMatchObject({
      'content-disposition': 'attachment; filename="points-members-2027-03-01.csv"',
      'x-content-type-options': 'nosniff',
    });
    next = err({ code: 'batch.too-large', max: 10000, total: 10001 });
    const large = await call('post', '/members/export', { format: 'csv' });
    expect([large.status, large.body]).toMatchObject([
      413,
      { details: { max: 10000, total: 10001 } },
    ]);
  });

  it('reports what is owed, and sets the level of the warning', async () => {
    const moved = {
      given: 100n,
      used: 5n,
      takenBack: 4n,
      ended: 3n,
      correctedUp: 2n,
      correctedDown: 1n,
    };
    next = ok({
      open: false,
      currency: 'AUD',
      totals: { usable: 90n, short: -7n, pending: 30n, held: 10n },
      owed: 100n,
      owedMinor: 85n,
      pendingMinor: null,
      alert: { version: 1, currency: 'AUD', levelMinor: 80n },
      passed: true,
      months: [{ month: '2027-03-01', moved }],
      at: START,
    });
    expect((await call('get', '/liability')).body).toEqual({
      open: false,
      currency: 'AUD',
      owed: '100',
      owedMinor: '85',
      usable: '90',
      held: '10',
      pending: '30',
      pendingMinor: null,
      short: '-7',
      alert: { version: 1, levelMinor: '80' },
      passed: true,
      months: [
        {
          month: '2027-03-01',
          given: '100',
          used: '5',
          takenBack: '4',
          ended: '3',
          correctedUp: '2',
          correctedDown: '1',
        },
      ],
      at: START.toString(),
    });
    next = ok({ version: 2, currency: 'AUD', levelMinor: null });
    const set = { levelMinor: null, expectedVersion: 1 };
    const answer = await call('put', '/liability/alert', set);
    expect([answer.status, answer.body]).toEqual([200, { version: 2, levelMinor: null }]);
    expect(calls.at(-1)).toEqual({ name: 'alert', input: set });
  });
});
