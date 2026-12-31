import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AdminExportConnectedAccounts } from '../src/modules/payments/application/use-cases/admin-export-connected-accounts.use-case';
import { AdminListConnectedAccounts } from '../src/modules/payments/application/use-cases/admin-list-connected-accounts.use-case';
import { AdminViewConnectedAccount } from '../src/modules/payments/application/use-cases/admin-view-connected-account.use-case';
import { CheckConnectedAccount } from '../src/modules/payments/application/use-cases/check-connected-account.use-case';
import { CloseConnectedAccount } from '../src/modules/payments/application/use-cases/close-connected-account.use-case';
import { ConnectPayoutAccount } from '../src/modules/payments/application/use-cases/connect-payout-account.use-case';
import { OpenPayoutAccountLink } from '../src/modules/payments/application/use-cases/open-payout-account-link.use-case';
import { RemindPayoutAccount } from '../src/modules/payments/application/use-cases/remind-payout-account.use-case';
import { ReportPayoutAccountChange } from '../src/modules/payments/application/use-cases/report-payout-account-change.use-case';
import { ReportPayoutAccountChangeForSeller } from '../src/modules/payments/application/use-cases/report-payout-account-change-for-seller.use-case';
import { ResolvePayoutAccountReport } from '../src/modules/payments/application/use-cases/resolve-payout-account-change-report.use-case';
import { WithdrawPayoutAccountReport } from '../src/modules/payments/application/use-cases/withdraw-payout-account-change-report.use-case';
import { ViewPayoutAccount } from '../src/modules/payments/application/use-cases/view-payout-account.use-case';
import { PAYOUT_ACCOUNT_STATUS } from '../src/modules/payments/presentation/seller-payout-account.controller';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller payout-account routes and the admin connected-account routes over HTTP: the real
// guards and controllers; the use cases are stubs, so this proves the session, the panel
// population, CSRF and Origin, the closed `{ code }` body, the status of each refusal, the answer
// shape and `no-store`. The use cases have their own specs.

const START = Temporal.Instant.from('2026-10-15T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const UNTIL = START.add({ hours: 24 });
const CHANGE = id<'PayoutChange'>(0xc001);
const REPORT = {
  state: 'withdrawn' as const,
  channel: 'seller-panel' as const,
  reportedAt: START,
  withdrawnAt: UNTIL,
  pauseEndedAt: null,
  resolution: null,
  resolvedAt: null,
};

const view = (patch: object = {}) => ({
  status: 'enabled',
  ready: false,
  requirementsDue: 0,
  requirementsPastDue: false,
  secondFactorActive: true,
  coolingOffUntil: UNTIL,
  payoutsPaused: true,
  changes: [{ id: CHANGE, detectedAt: START, kind: 'updated' as const, report: REPORT }],
  ...patch,
});
const row = (patch: object = {}) => ({
  sellerId: SELLER,
  sellerName: null,
  status: 'enabled',
  ready: false,
  requirementsDue: 0,
  requirementsPastDue: false,
  coolingOffUntil: UNTIL,
  payoutsPaused: true,
  lastReadAt: START,
  createdAt: START,
  accountNumber: 1,
  closedAt: null,
  closable: true,
  ...patch,
});

it('maps every refusal code of the payout-account routes to its exact status', () => {
  expect(PAYOUT_ACCOUNT_STATUS).toMatchObject({
    'payments.payout-account.not-found': 404,
    'payments.payout-account.rejected': 409,
    'payments.payout-account.second-factor-required': 403,
    'payments.unavailable': 503,
    'second-factor.invalid': 400,
    'second-factor.locked': 429,
  });
});

describe.each(TEST_MARKETS)('payout account over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (_c: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ViewPayoutAccount)
          .useValue(stub('view'))
          .overrideProvider(ConnectPayoutAccount)
          .useValue(stub('connect'))
          .overrideProvider(OpenPayoutAccountLink)
          .useValue(stub('link'))
          .overrideProvider(AdminListConnectedAccounts)
          .useValue(stub('admin-list'))
          .overrideProvider(AdminExportConnectedAccounts)
          .useValue(stub('admin-export'))
          .overrideProvider(AdminViewConnectedAccount)
          .useValue(stub('admin-view'))
          .overrideProvider(CheckConnectedAccount)
          .useValue(stub('check'))
          .overrideProvider(CloseConnectedAccount)
          .useValue(stub('close'))
          .overrideProvider(RemindPayoutAccount)
          .useValue(stub('remind'))
          .overrideProvider(ReportPayoutAccountChange)
          .useValue(stub('report'))
          .overrideProvider(WithdrawPayoutAccountReport)
          .useValue(stub('withdraw'))
          .overrideProvider(ReportPayoutAccountChangeForSeller)
          .useValue(stub('admin-report'))
          .overrideProvider(ResolvePayoutAccountReport)
          .useValue(stub('admin-resolve')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'pay-seed-0001'), {});
    const ownerRole = [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!.id;
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 3,
      createdAt: START,
    });
    for (const [accountId, population, label] of [
      [OWNER, 'seller', 'owner'],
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
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe001),
      marketId,
      accountId: OWNER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }

  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? OWNER : ADMIN,
        population,
        sellerId: population === 'seller' ? SELLER : null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const seller = () => sessionOf('seller', 1);
  const admin = () => sessionOf('admin', 2);

  const call = (
    method: 'get' | 'post',
    population: 'seller' | 'admin',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };
  const ACCOUNT = '/payments/seller/payout-account';
  const ADMIN_LIST = '/payments/admin/connected-accounts';

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(view());
  });
  afterEach(async () => {
    await app?.close();
  });

  describe('seller', () => {
    it('answers the state with the waiting period, the pause, the factor flag and the changes', async () => {
      await boot();
      const res = await call('get', 'seller', ACCOUNT, seller());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        status: 'enabled',
        ready: false,
        requirementsDue: 0,
        requirementsPastDue: false,
        secondFactorActive: true,
        coolingOffUntil: UNTIL.toString(),
        payoutsPaused: true,
        changes: [
          {
            id: CHANGE,
            detectedAt: START.toString(),
            kind: 'updated',
            report: { ...REPORT, reportedAt: START.toString(), withdrawnAt: UNTIL.toString() },
          },
        ],
      });
      next = ok(view({ coolingOffUntil: null, payoutsPaused: false, changes: [] }));
      expect((await call('get', 'seller', ACCOUNT, seller())).body).toMatchObject({
        coolingOffUntil: null,
        changes: [],
      });
    });

    it('passes the code of the closed JSON body to connect and link, and adds the page url', async () => {
      await boot();
      const session = seller();
      next = ok({ ...view(), url: 'https://connect.stripe.test/setup/s/abc' });

      const connect = await call('post', 'seller', ACCOUNT, session, { code: '123456' });
      expect(connect.status).toBe(200);
      expect(connect.headers['cache-control']).toBe('no-store');
      expect(connect.body).toMatchObject({
        url: 'https://connect.stripe.test/setup/s/abc',
        secondFactorActive: true,
        payoutsPaused: true,
      });
      const link = await call('post', 'seller', `${ACCOUNT}/link`, session, { code: 'abcd-efgh' });
      expect(link.status).toBe(200);
      expect(calls).toEqual([
        { name: 'connect', input: { code: '123456' } },
        { name: 'link', input: { code: 'abcd-efgh' } },
      ]);
    });

    it('refuses a write without CSRF or a same-origin panel, with a stray field and not as JSON', async () => {
      await boot();
      const session = seller();
      const body = { code: '123456' };

      expect((await call('post', 'seller', ACCOUNT, { cookie: session.cookie }, body)).status).toBe(
        403,
      );
      const noOrigin = await http()
        .post(ACCOUNT)
        .set({ 'x-market-id': code, ...session })
        .send(body);
      expect(noOrigin.status).toBe(403);
      const crossSite = await http()
        .post(ACCOUNT)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('sec-fetch-site', 'cross-site')
        .send(body);
      expect(crossSite.status).toBe(403);
      const extra = await call('post', 'seller', ACCOUNT, session, { code: '1', url: 'x' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({ code: 'validation.failed' });
      const text = await http()
        .post(ACCOUNT)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it('maps the two-step refusals: required, invalid, locked with its wait, and the rest', async () => {
      await boot();
      const session = seller();
      const post = (path = ACCOUNT) => call('post', 'seller', path, session, { code: '000000' });

      next = err({ code: 'payments.payout-account.second-factor-required' });
      const required = await post();
      expect(required.status).toBe(403);
      expect(required.body).toEqual({
        statusCode: 403,
        code: 'payments.payout-account.second-factor-required',
      });
      next = err({ code: 'second-factor.invalid' });
      const invalid = await post(`${ACCOUNT}/link`);
      expect(invalid.status).toBe(400);
      expect(invalid.body).toEqual({ statusCode: 400, code: 'second-factor.invalid' });
      next = err({ code: 'second-factor.locked', retryAfterSeconds: 900 });
      const locked = await post();
      expect(locked.status).toBe(429);
      expect(locked.headers['retry-after']).toBe('900');
      expect(locked.body).toEqual({
        statusCode: 429,
        code: 'second-factor.locked',
        details: { retryAfterSeconds: 900 },
      });
      next = err({ code: 'payments.payout-account.not-found' });
      expect((await post(`${ACCOUNT}/link`)).status).toBe(404);
      next = err({ code: 'payments.payout-account.rejected' });
      expect((await post()).status).toBe(409);
      next = err({ code: 'payments.unavailable' });
      expect((await post()).status).toBe(503);
      next = err({ code: 'access.denied' });
      expect((await post()).status).toBe(403);
    });

    it('reports a change and takes it back with a code, and maps the refusals', async () => {
      await boot();
      const session = seller();
      const post = (step: string, headers: Record<string, string> = session, body: object = {}) =>
        call('post', 'seller', `${ACCOUNT}/changes/${CHANGE}/${step}`, headers, {
          code: '123456',
          ...body,
        });
      for (const step of ['report', 'withdraw']) {
        const res = await post(step);
        expect([res.status, res.headers['cache-control']]).toEqual([200, 'no-store']);
        expect(res.body).toMatchObject({ changes: [{ id: CHANGE }] });
      }
      const input = { changeId: CHANGE, code: '123456' };
      expect(calls).toEqual([
        { name: 'report', input },
        { name: 'withdraw', input },
      ]);
      calls = [];
      expect((await post('report', { cookie: session.cookie })).status).toBe(403);
      expect((await post('report', session, { changeId: 'other' })).status).toBe(400);
      expect(calls).toEqual([]);
      for (const [step, code, status] of [
        ['report', 'payments.payout-account.change-not-found', 404],
        ['report', 'payments.payout-account.second-factor-required', 403],
        ['withdraw', 'payments.payout-account.report-not-withdrawable', 409],
      ] as const) {
        next = err({ code });
        const refused = await post(step);
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([status, code]);
      }
    });
  });

  describe('admin', () => {
    const COUNTS = { all: 1, 'not-started': 0, pending: 0, enabled: 1, restricted: 0, rejected: 0 };
    const page = (patch: object = {}) => ({
      items: [{ ...row(), sellerName: 'Halal Corner', actions: ['open'] }],
      counts: COUNTS,
      total: 1,
      page: 2,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      nextCursor: null,
      ...patch,
    });

    it('lists the accounts as a super list, page numbers as numbers, answering the contract row only', async () => {
      await boot();
      next = ok(page());

      const res = await call(
        'get',
        'admin',
        `${ADMIN_LIST}?status=enabled&ready=no&q=corner&page=2&pageSize=25&sort=last-read&direction=asc`,
        admin(),
      );

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        items: [
          {
            sellerId: SELLER,
            sellerName: 'Halal Corner',
            status: 'enabled',
            ready: false,
            requirementsDue: 0,
            requirementsPastDue: false,
            coolingOffUntil: UNTIL.toString(),
            payoutsPaused: true,
            closedAt: null,
            lastReadAt: START.toString(),
            createdAt: START.toString(),
            actions: ['open'],
          },
        ],
        counts: COUNTS,
        total: 1,
        page: 2,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        nextCursor: null,
      });
      expect(calls).toEqual([
        {
          name: 'admin-list',
          input: {
            status: 'enabled',
            ready: 'no',
            q: 'corner',
            page: 2,
            pageSize: 25,
            sort: 'last-read',
            direction: 'asc',
          },
        },
      ]);
    });

    it("answers the older card's cursor, and maps a failed store search to 503", async () => {
      await boot();
      next = ok(
        page({ counts: null, total: null, page: 1, paging: 'prev-next', nextCursor: '1.c' }),
      );
      const res = await call('get', 'admin', `${ADMIN_LIST}?status=enabled&cursor=abc`, admin());
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ counts: null, nextCursor: '1.c' });
      expect(calls).toEqual([{ name: 'admin-list', input: { status: 'enabled', cursor: 'abc' } }]);
      next = err({ code: 'payments.search-unavailable' });
      expect((await call('get', 'admin', `${ADMIN_LIST}?q=corner`, admin())).status).toBe(503);
    });

    it('sends the accounts file as an attachment, and maps too large and not found', async () => {
      await boot();
      const session = admin();
      next = ok({
        filename: 'seller-accounts-2026-11-02.csv',
        contentType: 'text/csv; charset=utf-8',
        chunks: ['\uFEFFSeller\r\n', 'row\r\n'],
      });
      const file = await call(
        'get',
        'admin',
        `${ADMIN_LIST}/export?status=enabled&format=csv`,
        session,
      );
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="seller-accounts-2026-11-02.csv"',
      );
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.text).toContain('row');
      next = err({ code: 'batch.too-large', max: 10000, total: 10001 });
      const big = await call('get', 'admin', `${ADMIN_LIST}/export`, session);
      expect(big.status).toBe(413);
      expect(big.body).toEqual({
        statusCode: 413,
        code: 'batch.too-large',
        details: { max: 10000, total: 10001 },
      });
      next = err({ code: 'payments.connected-account.not-found' });
      expect((await call('get', 'admin', `${ADMIN_LIST}/export?ids=x`, session)).status).toBe(404);
      expect(calls).toEqual([
        { name: 'admin-export', input: { status: 'enabled', format: 'csv' } },
        { name: 'admin-export', input: {} },
        { name: 'admin-export', input: { ids: 'x' } },
      ]);
    });

    it('views one account with its changes and maps invalid, not found and denied', async () => {
      await boot();
      const session = admin();
      const one = `${ADMIN_LIST}/${SELLER}`;
      next = ok({
        ...row(),
        changes: [{ id: CHANGE, detectedAt: START, kind: 'initial', report: null }],
      });

      const res = await call('get', 'admin', one, session);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        sellerId: SELLER,
        changes: [{ id: CHANGE, detectedAt: START.toString(), kind: 'initial', report: null }],
      });
      expect(calls).toEqual([{ name: 'admin-view', input: { sellerId: SELLER } }]);

      next = err({ code: 'payments.connected-account.not-found' });
      const missing = await call('get', 'admin', one, session);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({
        statusCode: 404,
        code: 'payments.connected-account.not-found',
      });
      next = err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
      const invalid = await call('get', 'admin', `${ADMIN_LIST}/nope`, session);
      expect(invalid.status).toBe(400);
      expect(invalid.body).toMatchObject({ details: { fields: [{ path: 'sellerId' }] } });
      next = err({ code: 'access.denied' });
      expect((await call('get', 'admin', ADMIN_LIST, session)).status).toBe(403);
    });

    it('checks one account now and reminds its owner, with every refusal', async () => {
      await boot();
      const session = admin();
      const post = (action: string, headers: Record<string, string> = session) =>
        call('post', 'admin', `${ADMIN_LIST}/${SELLER}/${action}`, headers);
      next = ok({ outcome: 'checked', bankCompared: true, account: { ...row(), changes: [] } });
      const checked = await post('check');
      expect(checked.status).toBe(200);
      expect(checked.headers['cache-control']).toBe('no-store');
      expect(checked.body).toMatchObject({
        outcome: 'checked',
        bankCompared: true,
        account: { sellerId: SELLER, status: 'enabled', changes: [] },
      });
      next = ok({ state: 'reminded-today' });
      const reminded = await post('remind');
      expect([reminded.status, reminded.body]).toEqual([200, { state: 'reminded-today' }]);
      expect(calls).toEqual([
        { name: 'check', input: { sellerId: SELLER } },
        { name: 'remind', input: { sellerId: SELLER } },
      ]);

      for (const [action, error, status] of [
        ['check', { code: 'payments.connected-account.not-started' }, 409],
        ['check', { code: 'payment.provider-unavailable' }, 503],
        ['remind', { code: 'payments.reminder.seller-not-found' }, 404],
        ['remind', { code: 'access.unavailable' }, 503],
        ['remind', { code: 'access.denied' }, 403],
      ] as const) {
        next = err(error);
        const refused = await post(action);
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([
          status,
          error.code,
        ]);
      }
      next = err({ code: 'payments.reminder.not-needed', reason: 'in-review' });
      expect((await post('remind')).body).toEqual({
        statusCode: 409,
        code: 'payments.reminder.not-needed',
        details: { reason: 'in-review' },
      });
      next = err({ code: 'request.throttled', retryAfterSeconds: 90 });
      const throttled = await post('check');
      expect(throttled.status).toBe(429);
      expect(throttled.headers['retry-after']).toBe('90');

      calls = [];
      expect((await post('remind', { cookie: session.cookie })).status).toBe(403);
      expect(calls).toEqual([]);
    });

    it('closes an account with the code of that seller, and maps the refusals', async () => {
      await boot();
      const session = admin();
      const close = (headers: Record<string, string> = session) =>
        call('post', 'admin', `${ADMIN_LIST}/${SELLER}/close`, headers);
      next = ok({ ...row(), changes: [] });
      const closed = await close();
      expect([closed.status, closed.headers['cache-control']]).toEqual([200, 'no-store']);
      expect(calls).toEqual([{ name: 'close', input: { sellerId: SELLER } }]);

      calls = [];
      expect((await close({ cookie: session.cookie })).status).toBe(403);
      expect(calls).toEqual([]);

      const details = { actionKey: 'payments.connected-account.close', subject: `${SELLER}:close` };
      next = err({ code: 'second-factor.required', ...details });
      expect((await close()).body).toEqual({
        statusCode: 403,
        code: 'second-factor.required',
        details,
      });
      for (const [code, status] of [
        ['payments.connected-account.not-found', 404],
        ['payments.connected-account.not-started', 409],
        ['payments.connected-account.already-closed', 409],
        ['payments.connected-account.balance-remaining', 409],
        ['payment.provider-unavailable', 503],
        ['access.denied', 403],
      ] as const) {
        next = err({ code });
        const refused = await close();
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([status, code]);
      }
    });

    it('reports a change for the seller and settles it, naming the subject of a missing code', async () => {
      await boot();
      const session = admin();
      const post = (step: string, body?: object, headers: Record<string, string> = session) =>
        call('post', 'admin', `${ADMIN_LIST}/${SELLER}/changes/${CHANGE}/${step}`, headers, body);
      next = ok({ ...row(), changes: [] });
      const reported = await post('report');
      expect([reported.status, reported.headers['cache-control']]).toEqual([200, 'no-store']);
      expect((await post('resolve', { resolution: 'account-closed' })).status).toBe(200);
      // A stray field is no resolution.
      await post('resolve', { resolution: 'account-closed', x: 1 });
      const input = { sellerId: SELLER, changeId: CHANGE };
      expect(calls).toEqual([
        { name: 'admin-report', input },
        { name: 'admin-resolve', input: { ...input, resolution: 'account-closed' } },
        { name: 'admin-resolve', input },
      ]);
      calls = [];
      expect((await post('report', undefined, { cookie: session.cookie })).status).toBe(403);
      expect(calls).toEqual([]);

      const details = {
        actionKey: 'payments.payout-account-report.manage',
        subject: `${CHANGE}:report`,
      };
      next = err({ code: 'second-factor.required', ...details });
      expect((await post('report')).body).toEqual({
        statusCode: 403,
        code: 'second-factor.required',
        details,
      });
      for (const [code, status] of [
        ['payments.payout-account.change-not-found', 404],
        ['payments.payout-account.report-not-withdrawn', 409],
        ['payments.payout-account.report-settled', 409],
        ['payments.payout-account.not-closed', 409],
        ['access.denied', 403],
      ] as const) {
        next = err({ code });
        const refused = await post('resolve', { resolution: 'owner-confirmed' });
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([status, code]);
      }
    });
  });
});
