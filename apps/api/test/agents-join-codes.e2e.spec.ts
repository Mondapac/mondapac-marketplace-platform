import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { IssueJoinCode } from '../src/modules/agents/application/use-cases/issue-join-code.use-case';
import { RevokeJoinCode } from '../src/modules/agents/application/use-cases/revoke-join-code.use-case';
import { AGENTS_STATUS } from '../src/modules/agents/presentation/http-answers';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The join code routes over HTTP (agents B1 part 3a; Hassan M1 on PR #1887): the real guards and
// controller, the use cases stubbed. Proves the admin session, the two-step guard on issue (none
// on revoke), Origin and CSRF, the closed JSON body, `no-store` on every answer (the code is
// answered once), the status of each refusal, and that only the code's 200 answer holds it.

const START = Temporal.Instant.from('2026-12-16T09:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const n12 = (n: number) => n.toString(16).padStart(12, '0');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n12(n)}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const SELLER_ACCOUNT = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const CODE_ID = id<'JoinCode'>(0xc001);
const INVITATION_ID = id<'Invitation'>(0xc002);
const PATH = '/agents/admin/join-codes';
const ACTION = 'agents.join-code.issue';
const CODE = 'ABCD-1234-EFGH';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the agents routes to its exact status', () => {
  expect(AGENTS_STATUS).toEqual({
    'validation.failed': 400,
    'agents.code-not-found': 404,
    'agents.disabled': 409,
    'agents.code-open': 409,
    'agents.code-closed': 409,
    'agents.account-exists': 409,
    'agents.code-rejected': 400,
    'agents.already-joined': 409,
    'password.rejected': 400,
    'invitation.enrolment-expired': 400,
    'second-factor.invalid': 400,
    'second-factor.locked': 429,
    'request.busy': 503,
    'request.throttled': 429,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
  });
});

describe.each(TEST_MARKETS)('agent join codes over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  let actorKinds: string[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ name, input });
      actorKinds.push(context.actor.kind);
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
          .overrideProvider(IssueJoinCode)
          .useValue(stub('issue'))
          .overrideProvider(RevokeJoinCode)
          .useValue(stub('revoke')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'agents-seed-01'), {});
    for (const [accountId, population, label] of [
      [ADMIN, 'admin', 'admin'],
      [SELLER_ACCOUNT, 'seller', 'seller'],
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
    fakes.factors.set(ADMIN, {
      id: id<'SecondFactor'>(0xf3aa),
      marketId,
      accountId: ADMIN,
      state: 'active',
      secretCiphertext: 'sealed',
      pendingSecretCiphertext: null,
      lastAcceptedStep: 1,
      activatedAt: START,
      lockedAt: null,
      createdAt: START,
      recoveryCodes: Array.from({ length: 10 }, (_, i) => ({
        position: i + 1,
        codeHash: new Uint8Array(32).fill(i + 1),
        usedAt: null,
      })),
      version: 1,
    });
  }

  const sessionIdOf = (n: number) => id<'Session'>(0xf100 + n);
  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: sessionIdOf(n),
        marketId,
        accountId: population === 'seller' ? SELLER_ACCOUNT : ADMIN,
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
  const prove = (n: number) =>
    fakes.stepUpProofs.set(`${code}|${sessionIdOf(n)}|${ACTION}`, clock.now());

  const post = (path: string, headers: Record<string, string>, body?: unknown) => {
    const req = http()
      .post(path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return body === undefined ? req : req.send(body as object);
  };
  const BODY = { email: 'new.agent@example.com', startingRateBps: 1500, expiresInHours: 24 };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actorKinds = [];
    next = ok({
      codeId: CODE_ID,
      invitationId: INVITATION_ID,
      code: CODE,
      expiresAt: START.add({ hours: 24 }),
      startingRateBps: 1500,
    });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('issues with a fresh two-step proof: the code once, no-store, the body and the origin to the use case', async () => {
    await boot();
    const session = sessionOf('admin', 1);
    prove(1);
    const issued = await post(PATH, session, BODY);
    expect(issued.status).toBe(200);
    expect(issued.headers['cache-control']).toBe('no-store');
    expect(issued.body).toEqual({
      codeId: CODE_ID,
      invitationId: INVITATION_ID,
      code: CODE,
      expiresAt: '2026-12-17T09:00:00Z',
      startingRateBps: 1500,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'issue', input: BODY });
    expect(typeof (calls[0]!.input as { origin: unknown }).origin).toBe('string');
  });

  it('refuses an issue without a fresh two-step proof before the use case', async () => {
    await boot();
    const refused = await post(PATH, sessionOf('admin', 1), BODY);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      code: 'second-factor.required',
      details: { actionKey: ACTION },
    });
    expect(JSON.stringify(refused.body)).not.toContain(CODE);
    expect(calls).toEqual([]);
  });

  it('refuses a body that is not JSON or names an unknown field, with no-store', async () => {
    await boot();
    const session = sessionOf('admin', 1);
    prove(1);
    const form = await http()
      .post(PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .type('form')
      .send('email=a%40example.com');
    expect(form.status).toBe(415);
    expect(form.headers['cache-control']).toBe('no-store');
    prove(1);
    const extra = await post(PATH, session, { ...BODY, code: 'ABCD-1234-EFGH' });
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'code', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
  });

  it('answers each refusal of the use case with its status and no-store, never with a code', async () => {
    await boot();
    const session = sessionOf('admin', 1);
    for (const [error, status] of [
      [{ code: 'agents.disabled' }, 409],
      [{ code: 'agents.code-open' }, 409],
      [{ code: 'agents.account-exists' }, 409],
      [{ code: 'access.denied' }, 403],
      [{ code: 'access.unavailable' }, 503],
    ] as const) {
      prove(1);
      next = err(error);
      const refused = await post(PATH, session, BODY);
      expect([error.code, refused.status]).toEqual([error.code, status]);
      expect(refused.headers['cache-control']).toBe('no-store');
      expect(refused.body).toEqual({ statusCode: status, code: error.code });
    }
    prove(1);
    next = err({ code: 'request.throttled', retryAfterSeconds: 120 });
    const throttled = await post(PATH, session, BODY);
    expect(throttled.status).toBe(429);
    expect(throttled.headers['retry-after']).toBe('120');
  });

  it('refuses a missing CSRF token, a foreign Origin and a cross-site fetch', async () => {
    await boot();
    const session = sessionOf('admin', 1);
    prove(1);
    const { cookie } = session;
    expect((await post(PATH, { cookie }, BODY)).status).toBe(403);
    expect((await post(PATH, { ...session, origin: 'https://evil.example' }, BODY)).status).toBe(
      403,
    );
    expect((await post(PATH, { ...session, 'sec-fetch-site': 'cross-site' }, BODY)).status).toBe(
      403,
    );
    expect(calls).toEqual([]);
  });

  it('reads only the admin session: a seller cookie reaches the routes as anonymous', async () => {
    await boot();
    await http()
      .post(`${PATH}/${CODE_ID}/revoke`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...sessionOf('seller', 2) });
    // The real gate refuses the anonymous actor (access.unauthenticated); the stub only records it.
    expect(actorKinds.every((kind) => kind === 'anonymous')).toBe(true);
  });

  it('revokes with no two-step proof and no body, answering no-store', async () => {
    await boot();
    next = ok({ codeId: CODE_ID, invitationRevoked: true });
    const revoked = await post(`${PATH}/${CODE_ID}/revoke`, sessionOf('admin', 1));
    expect(revoked.status).toBe(200);
    expect(revoked.headers['cache-control']).toBe('no-store');
    expect(revoked.body).toEqual({ codeId: CODE_ID, invitationRevoked: true });
    expect(calls).toEqual([{ name: 'revoke', input: { codeId: CODE_ID } }]);

    next = err({ code: 'agents.code-closed' });
    const closed = await post(`${PATH}/${CODE_ID}/revoke`, sessionOf('admin', 1));
    expect(closed.status).toBe(409);
    expect(closed.headers['cache-control']).toBe('no-store');
  });
});
