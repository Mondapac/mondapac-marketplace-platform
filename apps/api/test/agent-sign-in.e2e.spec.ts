import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { TOTP } from '../src/modules/identity/domain/totp';
import { hotp } from '../src/modules/identity/infrastructure/second-factor/totp';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import {
  panelHeaders,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from './support/test-config';
import { wrongTotpCode } from './support/wrong-totp-code';

// Agent sign-in over HTTP (ADR-0045 decisions 4 to 7; agents A2): the real guards, controllers
// and use cases, identity's database ports as in-memory fakes and a fixed clock, on AU and ZZ with
// their own agent session lifetimes. A password alone never opens an agent session; the code step
// opens one only for an active agent; the agent routes take only agent sessions and agent
// sessions open no admin route.

const START = Temporal.Instant.from('2026-12-13T10:00:00Z');
const PASSWORD = 'correct horse battery staple';
const MARKETS = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

const fakes = new IdentityFakes();
jest.setTimeout(30_000);

const AGENT = '01990000-0000-7000-8000-00000000a001' as Id<'Account'>;
const ADMIN = '01990000-0000-7000-8000-00000000a002' as Id<'Account'>;

const cookieOf = (setCookie: unknown): string => {
  const [line] = Array.isArray(setCookie) ? (setCookie as string[]) : [String(setCookie)];
  return line!;
};

describe.each(TEST_MARKETS)('agent sign-in over HTTP in market %s (agents A2)', (code) => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let secret: Uint8Array;
  const http = () => request(app.getHttpServer());
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const lifetime = MARKETS.get(testMarketId(code))!.identity.sessions.agent!;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    http()
      .post(`/identity/agent/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'agent'), ...headers })
      .send(body as object);
  const codeNow = () =>
    hotp(secret, Math.floor(clock.now().epochMilliseconds / 1000 / TOTP.periodSeconds));

  function seedAccount(id: Id<'Account'>, population: 'agent' | 'admin', email: string): void {
    fakes.seedAccount({
      id,
      marketId,
      population,
      email: { typed: email, normalized: email.toLowerCase() },
      displayName: population === 'agent' ? 'Sara Agent' : 'Ali Admin',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: START },
    });
  }

  async function seedFactor(id: Id<'Account'>, n: number): Promise<void> {
    await fakes.subjectKeyService.createKey(market, id);
    fakes.factors.set(id, {
      id: `01990000-0000-7000-8000-00000000f00${n}` as Id<'SecondFactor'>,
      marketId,
      accountId: id,
      state: 'active',
      secretCiphertext: await fakes.secrets.seal(market, id, secret),
      pendingSecretCiphertext: null,
      lastAcceptedStep: null,
      activatedAt: START,
      lockedAt: null,
      createdAt: START,
      recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
        position: index + 1,
        codeHash: new Uint8Array(32).fill(index + 1),
        usedAt: null,
      })),
      version: 1,
    });
  }

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    secret = new Uint8Array(randomBytes(20));
    seedAccount(AGENT, 'agent', 'Sara.Agent@Example.com');
    await seedFactor(AGENT, 1);
    fakes.agentAccess.set(AGENT, { marketId: code, state: 'active' });
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) => fakes.override(builder).overrideProvider(CLOCK).useValue(clock),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  async function signedIn(): Promise<string> {
    const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
    expect(step.status).toBe(200);
    const done = await post('second-factor', {
      challengeToken: (step.body as { challengeToken: string }).challengeToken,
      code: codeNow(),
    });
    expect(done.status).toBe(200);
    return cookieOf(done.headers['set-cookie']);
  }

  it('signs an active agent in with the password and the code, into a Strict browser-only session', async () => {
    const step = await post('sign-in', { email: 'Sara.Agent@Example.com', password: PASSWORD });
    expect(step.status).toBe(200);
    expect(step.body).toMatchObject({ code: 'second-factor-required' });
    expect(Object.keys(step.body as object).sort()).toEqual([
      'challengeToken',
      'code',
      'expiresAt',
    ]);
    // A correct password opens no session (ADR-0045 decision 4).
    expect(fakes.sessions.size).toBe(0);

    const done = await post('second-factor', {
      challengeToken: (step.body as { challengeToken: string }).challengeToken,
      code: codeNow(),
    });
    expect(done.status).toBe(200);
    expect(Object.keys(done.body as object).sort()).toEqual(['code', 'csrfToken']);
    const cookie = cookieOf(done.headers['set-cookie']);
    expect(cookie.startsWith(`__Host-session-agent-${code}=`)).toBe(true);
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toMatch(/Max-Age|Expires|Domain/i);
    expect(fakes.audits.map((a) => a.action)).toContain('identity.agent-session.opened');
    const [session] = [...fakes.sessions.values()];
    expect(session!.session.population).toBe('agent');

    const summary = await http()
      .get('/identity/agent/session')
      .set({ 'x-market-id': code, cookie: cookie.split(';', 1)[0]! });
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      accountId: AGENT,
      population: 'agent',
      secondFactorActive: true,
      displayName: 'Sara Agent',
      session: { idleTimeoutSeconds: lifetime.idleTimeoutMinutes * 60 },
    });
    // Allowed fields only: no role, no keys (ADR-0045 decision 6).
    expect(Object.keys(summary.body as object).sort()).toEqual(
      [
        'accountId',
        'csrfToken',
        'displayName',
        'email',
        'lastSignInAt',
        'locale',
        'marketTimezone',
        'population',
        'secondFactorActive',
        'session',
        'timezone',
      ].sort(),
    );
  });

  it('signs out: the session is revoked and the cookie cleared', async () => {
    const cookie = (await signedIn()).split(';', 1)[0]!;
    const csrf = (
      (await http().get('/identity/agent/session').set({ 'x-market-id': code, cookie })).body as {
        csrfToken: string;
      }
    ).csrfToken;

    const out = await post('sign-out', {}, { cookie, 'x-csrf-token': csrf });
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ code: 'signed-out' });
    expect(cookieOf(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
    const after = await http().get('/identity/agent/session').set({ 'x-market-id': code, cookie });
    expect(after.status).toBe(401);
  });

  it('refuses a wrong code and opens no session', async () => {
    const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
    const wrong = await post('second-factor', {
      challengeToken: (step.body as { challengeToken: string }).challengeToken,
      code: wrongTotpCode(
        (at) => hotp(secret, Math.floor(at.epochMilliseconds / 1000 / TOTP.periodSeconds)),
        clock.now(),
      ),
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ code: 'second-factor.invalid' });
    expect(fakes.sessions.size).toBe(0);
  });

  it('answers second-factor.not-enrolled to an agent with no active factor, and mails nothing', async () => {
    fakes.factors.clear();

    const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
    expect(step.status).toBe(403);
    expect(step.body).toMatchObject({ code: 'second-factor.not-enrolled' });
    expect(fakes.links.size).toBe(0);
    expect(fakes.sessions.size).toBe(0);
  });

  it.each([
    ['suspended', 'suspended' as const],
    ['without an access row', null],
  ])(
    'refuses an agent %s after the code: agent-access.suspended, no session',
    async (_c, state) => {
      if (state === null) fakes.agentAccess.delete(AGENT);
      else fakes.agentAccess.set(AGENT, { marketId: code, state });

      const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
      const done = await post('second-factor', {
        challengeToken: (step.body as { challengeToken: string }).challengeToken,
        code: codeNow(),
      });
      expect(done.status).toBe(403);
      expect(done.body).toMatchObject({ code: 'agent-access.suspended' });
      expect(fakes.sessions.size).toBe(0);
    },
  );

  it('refuses a disabled agent after the code: account.disabled, no session', async () => {
    fakes.accounts.set(AGENT, { ...fakes.accounts.get(AGENT)!, status: 'disabled' });

    const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
    expect(step.status).toBe(200);
    const done = await post('second-factor', {
      challengeToken: (step.body as { challengeToken: string }).challengeToken,
      code: codeNow(),
    });
    expect(done.status).toBe(403);
    expect(done.body).toMatchObject({ code: 'account.disabled' });
    expect(fakes.sessions.size).toBe(0);
  });

  it('answers second-factor.locked to an agent whose factor is locked, with the wait', async () => {
    fakes.factors.set(AGENT, { ...fakes.factors.get(AGENT)!, lockedAt: clock.now() });

    const step = await post('sign-in', { email: 'sara.agent@example.com', password: PASSWORD });
    expect(step.status).toBe(429);
    expect(step.body).toMatchObject({ code: 'second-factor.locked' });
    expect(Number(step.headers['retry-after'])).toBeGreaterThan(0);
    expect(fakes.challenges.size).toBe(0);
  });

  it('answers credentials.invalid to an admin account on the agent route', async () => {
    seedAccount(ADMIN, 'admin', 'Ali.Admin@Example.com');

    const step = await post('sign-in', { email: 'ali.admin@example.com', password: PASSWORD });
    expect(step.status).toBe(401);
    expect(step.body).toMatchObject({ code: 'credentials.invalid' });
  });

  it('refuses an unsafe agent request without the Origin of the agent panel', async () => {
    const step = await http()
      .post('/identity/agent/sign-in')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .send({ email: 'sara.agent@example.com', password: PASSWORD });
    expect(step.status).toBe(403);
    expect(step.body).toMatchObject({ code: 'request.csrf' });
  });

  describe('populations (ADR-0045 decision 6)', () => {
    it('an agent session opens no admin route, under either cookie name', async () => {
      const token = (await signedIn()).split(';', 1)[0]!.split('=')[1]!;

      for (const cookie of [
        `__Host-session-agent-${code}=${token}`,
        `__Host-session-admin-${code}=${token}`,
      ]) {
        const admin = await http()
          .get('/identity/admin/session')
          .set({ 'x-market-id': code, cookie });
        expect([401, 403]).toContain(admin.status);
      }
    });

    it('an admin session opens no agent route', async () => {
      const token = (await signedIn()).split(';', 1)[0]!.split('=')[1]!;
      // The same token under the admin name is not an agent session for the agent route either.
      const asAdmin = await http()
        .get('/identity/agent/session')
        .set({ 'x-market-id': code, cookie: `__Host-session-admin-${code}=${token}` });
      expect(asAdmin.status).toBe(401);
    });
  });
});
