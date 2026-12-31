import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { STEP_UP_CONSUMER_SOURCE } from '../src/platform/authz/step-up.guard';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MemoryRateLimitCounters } from './support/memory-rate-limit-counters';
import { FakeStepUp } from './support/step-up-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// "Login as Seller" (SEL-08, ADR-0088) over HTTP: the real guards, controllers and use cases, with
// identity's database ports in memory. The admin opens the panel, the seller panel swaps the
// one-use secret for its session cookie, and that session reads, changes nothing and signs out.

const START = Temporal.Instant.from('2026-12-31T02:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<T>;
const ADMIN = id<'Account'>(0xa001);
const VIEWER = id<'Account'>(0xa002);
const OWNER = id<'Account'>(0xb001);
const SELLER = id<'Seller'>(0xc001);

describe.each(TEST_MARKETS)('a visit to a seller panel over HTTP in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = market.marketId;
  const sellerCookie = `__Host-session-seller-${code}`;
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const stepUp = new FakeStepUp();
  const clock = new FixedClock(START);
  const limits = new MemoryRateLimitCounters();
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let sessions = 0;

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      rateLimitCounters: limits,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(STEP_UP_CONSUMER_SOURCE)
          .useValue(stepUp),
    }));
    await app.get(SeedRoles).execute(testCallContext(market, 'system'), {});
    person(ADMIN, 'admin', 'platform', 'platform-administrator');
    person(VIEWER, 'admin', 'platform', 'viewer');
    person(OWNER, 'seller', 'seller', null);
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 1,
      createdAt: START,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf1),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }, 60_000);
  afterAll(() => app.close());
  beforeEach(() => {
    fakes.acting.rows.length = 0;
    fakes.acting.views.length = 0;
    fakes.audits.length = 0;
    stepUp.proofs = 1;
    limits.reset();
  });

  function person(
    accountId: Id<'Account'>,
    population: 'admin' | 'seller',
    scope: 'platform' | 'seller',
    seedCode: string | null,
  ) {
    const email = `${accountId}@example.com`;
    fakes.seedAccount({
      id: accountId,
      marketId: marketId,
      population,
      email: { typed: email, normalized: email },
      displayName: 'Sam Lee',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const role = [...fakes.roles.values()].find(
      (r) =>
        r.scope === scope && (seedCode === null ? r.kind === 'system' : r.seedCode === seedCode),
    )!;
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(parseInt(accountId.slice(-4), 16) + 0x100000),
      marketId,
      accountId,
      roleId: role.id,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  }
  function signedIn(accountId: Id<'Account'>, population: 'admin' | 'seller') {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf000 + (sessions += 1)),
        marketId,
        accountId,
        population,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
        ...(population === 'seller' ? { sellerId: SELLER } : {}),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const http = () => request(app.getHttpServer());
  const inPanel = (panel: 'admin' | 'seller', headers: Record<string, string>) => ({
    'x-market-id': code,
    ...panelHeaders(code, panel),
    ...headers,
  });
  const open = (admin = signedIn(ADMIN, 'admin'), body: object = { reason: 'support-request' }) =>
    http().post(`/identity/admin/sellers/${SELLER}/panel`).set(inPanel('admin', admin)).send(body);
  const enter = (handover: string, headers: Record<string, string> = {}) =>
    http()
      .post('/identity/seller/support-session')
      .set(inPanel('seller', headers))
      .send({ handover });
  const read = (path: string, headers: Record<string, string>) =>
    http().get(path).set(inPanel('seller', headers));

  async function handover(): Promise<string> {
    const opened = await open();
    expect(opened.status).toBe(200);
    return new URL((opened.body as { url: string }).url).hash.slice(1);
  }
  const setCookieOf = (headers: object) =>
    ((headers as Record<string, unknown>)['set-cookie'] as string[] | undefined) ?? [];
  async function visit(headers: Record<string, string> = {}) {
    const entered = await enter(await handover(), headers);
    expect(entered.status).toBe(200);
    const cookie = setCookieOf(entered.headers)[0]!.split(';', 1)[0]!;
    const token = cookie.slice(sellerCookie.length + 1);
    return { cookie, 'x-csrf-token': csrfTokenFor(token) };
  }
  const audited = (verb: string) =>
    fakes.audits.filter((row) => row.action === `identity.seller-panel.${verb}`);

  it('opens with a code, enters once, and keeps both secrets out of the answers and logs', async () => {
    const opened = await open();
    expect(opened.status).toBe(200);
    expect(opened.headers['cache-control']).toBe('no-store');
    const url = new URL((opened.body as { url: string }).url);
    expect(url.pathname).toBe('/support-session');
    const secret = url.hash.slice(1);

    const entered = await enter(secret);
    expect(entered.status).toBe(200);
    expect(entered.headers['cache-control']).toBe('no-store');
    const [cookie, ...more] = setCookieOf(entered.headers);
    expect(more).toEqual([]);
    expect(cookie).toMatch(new RegExp(`^${sellerCookie}=`));
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=', 'Path=/']) {
      expect(cookie).toContain(attribute);
    }
    // A session cookie of the browser: it goes when the browser closes.
    expect(cookie).not.toMatch(/Max-Age|Expires/i);

    const token = cookie!.split(';', 1)[0]!.slice(sellerCookie.length + 1);
    expect(JSON.stringify(entered.body)).not.toContain(token);
    expect(JSON.stringify(logLines)).not.toContain(token);
    expect(JSON.stringify(logLines)).not.toContain(secret);

    const again = await enter(secret);
    expect(again.status).toBe(401);
    expect(again.body).toMatchObject({ code: 'handover.invalid' });
    expect(setCookieOf(again.headers)).toEqual([]);
  });

  it('needs the permission and a fresh code to open', async () => {
    const denied = await open(signedIn(VIEWER, 'admin'));
    expect([denied.status, denied.body]).toMatchObject([403, { code: 'access.denied' }]);
    stepUp.proofs = 0;
    const noCode = await open();
    expect([noCode.status, noCode.body]).toMatchObject([
      403,
      {
        code: 'second-factor.required',
        details: { actionKey: 'identity.seller-panel.open' },
      },
    ]);
    expect(fakes.acting.rows).toEqual([]);
  });

  it('reads as the store, names the admin, and records a page once but no poll of the frame', async () => {
    const session = await visit();
    const summary = await read('/identity/seller/session', session);
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      accountId: ADMIN,
      sellerId: SELLER,
      actingAs: { adminName: 'Sam Lee' },
    });
    const poll = { ...session, 'x-background-poll': '1' };
    expect((await read('/dashboard/seller/tasks', poll)).status).toBe(200);
    expect(audited('viewed')).toEqual([]);

    expect((await read('/dashboard/seller/tasks', session)).status).toBe(200);
    expect((await read('/dashboard/seller/tasks', session)).status).toBe(200);
    expect(audited('viewed').map((row) => row.after)).toMatchObject([{ view: 'tasks' }]);
  });

  it('does not stay open by itself: the poll of the frame is no use of the visit', async () => {
    const session = await visit();
    const poll = { ...session, 'x-background-poll': '1' };
    for (let minute = 0; minute < 14; minute += 2) {
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      expect((await read('/dashboard/seller/tasks', poll)).status).toBe(200);
    }
    clock.advance(Temporal.Duration.from({ minutes: 2 }));
    const late = await read('/dashboard/seller/tasks', poll);
    expect([late.status, late.body]).toMatchObject([401, { code: 'session.invalid' }]);
  });

  it('refuses every change', async () => {
    const session = await visit();
    for (const [method, path] of [
      ['post', '/sellers/store-status/busy'],
      ['post', '/identity/seller/change-password'],
      ['post', '/identity/seller/team/invitations'],
    ] as const) {
      const refused = await http()[method](path).set(inPanel('seller', session)).send({});
      if (refused.status === 404) throw new Error(`no such route: ${path}`);
      expect([path, refused.status, refused.body]).toMatchObject([
        path,
        403,
        { code: 'access.acting-as-refused' },
      ]);
    }
  });

  it('ends with the sign-out, which clears the cookie', async () => {
    const session = await visit();
    const out = await http()
      .post('/identity/seller/sign-out')
      .set(inPanel('seller', session))
      .send({});
    expect(out.status).toBe(200);
    expect(setCookieOf(out.headers)[0]).toMatch(new RegExp(`^${sellerCookie}=;.*Max-Age=0`, 'i'));
    expect(audited('closed').map((row) => row.after)).toMatchObject([{ reason: 'closed' }]);
    expect((await read('/identity/seller/session', session)).status).toBe(401);
  });

  it('never takes the place of a signed-in seller, and leaves the secret unspent', async () => {
    const secret = await handover();
    const refused = await enter(secret, signedIn(OWNER, 'seller'));
    expect([refused.status, refused.body]).toMatchObject([409, { code: 'seller-session.open' }]);
    expect(setCookieOf(refused.headers)).toEqual([]);
    expect((await enter(secret)).status).toBe(200);
  });

  it('takes the place of an older visit in the same browser', async () => {
    stepUp.proofs = 2;
    const older = await visit();
    const newer = await visit({ cookie: older.cookie });
    expect(newer.cookie).not.toBe(older.cookie);
    expect((await read('/identity/seller/session', older)).status).toBe(401);
    expect((await read('/identity/seller/session', newer)).status).toBe(200);
  });

  it('refuses a body that is not JSON, and another origin', async () => {
    const secret = await handover();
    const text = await http()
      .post('/identity/seller/support-session')
      .set({ ...inPanel('seller', {}), 'content-type': 'text/plain' })
      .send(secret);
    expect([text.status, text.body]).toMatchObject([415, { code: 'request.body-unsupported' }]);
    const foreign = await enter(secret, {
      origin: 'https://elsewhere.example',
      'sec-fetch-site': 'cross-site',
    });
    expect([foreign.status, foreign.body]).toMatchObject([403, { code: 'request.csrf' }]);
    expect((await enter(secret)).status).toBe(200);
  });
});
