import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CompleteAgentJoin } from '../src/modules/agents/application/use-cases/complete-agent-join.use-case';
import { RedeemAgentJoin } from '../src/modules/agents/application/use-cases/redeem-agent-join.use-case';
import { StartAgentJoin } from '../src/modules/agents/application/use-cases/start-agent-join.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The agent join routes over HTTP (agents B1 part 3b): the real guards and controller, the use
// cases stubbed. Proves the agent portal's Origin and Sec-Fetch-Site on the anonymous join routes,
// the closed JSON body, `no-store` on every answer (the secret and the recovery codes are answered
// once), the status of each refusal, that no session is read for the join and that the redeem
// reads only the agent session and its CSRF token.

const START = Temporal.Instant.from('2026-12-16T09:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const n12 = (n: number) => n.toString(16).padStart(12, '0');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n12(n)}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const AGENT = id<'Account'>(0xa201);
const ADMIN = id<'Account'>(0xa001);
const AGENT_ID = id<'Agent'>(0xa301);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const START_BODY = {
  token: 'mi1_link-token',
  code: 'ABCD-2345-WXYZ',
  displayName: 'New Agent',
  password: 'a long enough password',
  identifier: '53 004 085 616',
};
const COMPLETE_BODY = {
  ...START_BODY,
  secret: 'JBSWY3DPEHPK3PXP',
  tag: 'tag-1',
  expiresAt: '2026-12-16T09:15:00Z',
  totpCode: '123456',
  taxRegistered: true,
  timeZone: 'Australia/Brisbane',
};
const REDEEM_BODY = { identifier: '53 004 085 616', taxRegistered: false, timeZone: 'UTC' };

describe.each(TEST_MARKETS)('agent join over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string; population: string | null }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string; population?: string } }, input: unknown) => {
      calls.push({
        name,
        input,
        actor: context.actor.kind,
        population: context.actor.population ?? null,
      });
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
          .overrideProvider(StartAgentJoin)
          .useValue(stub('start'))
          .overrideProvider(CompleteAgentJoin)
          .useValue(stub('complete'))
          .overrideProvider(RedeemAgentJoin)
          .useValue(stub('redeem')),
    }));
    for (const [accountId, population] of [
      [AGENT, 'agent'],
      [ADMIN, 'admin'],
    ] as const) {
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${population}@Example.com`, normalized: `${population}@example.com` },
        displayName: population,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
    fakes.agentAccess.set(AGENT, { marketId: code, state: 'active' });
  }

  function sessionOf(population: 'agent' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'agent' ? AGENT : ADMIN,
        population,
        sellerId: null,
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

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    http()
      .post(`/agents/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'agent'), ...headers })
      .send(body as object);

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
  });
  afterEach(async () => {
    await app?.close();
  });

  it('starts a join as the anonymous actor: the body and the origin to the use case, no-store', async () => {
    await boot();
    next = ok({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Mondapac?secret=JBSWY3DPEHPK3PXP',
      tag: 'tag-1',
      expiresAt: START.add({ minutes: 15 }),
    });
    // A session cookie of the agent population is not read on the join.
    const started = await post('join/start', START_BODY, { cookie: sessionOf('agent', 1).cookie });
    expect(started.status).toBe(200);
    expect(started.headers['cache-control']).toBe('no-store');
    expect(started.headers['set-cookie']).toBeUndefined();
    expect(started.body).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Mondapac?secret=JBSWY3DPEHPK3PXP',
      tag: 'tag-1',
      expiresAt: '2026-12-16T09:15:00Z',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'start', input: START_BODY, actor: 'anonymous' });
    expect(typeof (calls[0]!.input as { origin: unknown }).origin).toBe('string');
  });

  it('completes a join: the recovery codes once, no session opened', async () => {
    await boot();
    next = ok({ recoveryCodes: ['aaaa-bbbb'], agentReady: true });
    const done = await post('join/complete', COMPLETE_BODY);
    expect(done.status).toBe(200);
    expect(done.headers['cache-control']).toBe('no-store');
    expect(done.headers['set-cookie']).toBeUndefined();
    expect(done.body).toEqual({ recoveryCodes: ['aaaa-bbbb'], agentReady: true });
    expect(calls[0]).toMatchObject({ name: 'complete', input: COMPLETE_BODY, actor: 'anonymous' });
  });

  it('refuses a body that is not JSON, not an object or names an unknown field', async () => {
    await boot();
    const form = await http()
      .post('/agents/join/start')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'agent') })
      .type('form')
      .send('token=x');
    expect(form.status).toBe(415);
    expect(form.headers['cache-control']).toBe('no-store');
    const extra = await post('join/complete', { ...COMPLETE_BODY, accountId: AGENT });
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
    });
    const list = await post('join/start', [START_BODY]);
    expect(list.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses the admin Origin, a foreign Origin and a cross-site fetch on the join', async () => {
    await boot();
    for (const headers of <Record<string, string>[]>[
      { ...panelHeaders(code, 'admin') },
      { origin: 'https://evil.example' },
      { 'sec-fetch-site': 'cross-site' },
    ]) {
      const refused = await post('join/start', START_BODY, headers);
      expect(refused.status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('answers each refusal with its status and no-store, never echoing the code or token', async () => {
    await boot();
    for (const [error, status, details] of [
      [{ code: 'agents.code-rejected' }, 400, undefined],
      [
        { code: 'validation.failed', fields: [{ path: 'identifier', code: 'identifier.format' }] },
        400,
        { fields: [{ path: 'identifier', code: 'identifier.format' }] },
      ],
      [{ code: 'password.rejected', rule: 'too-short' }, 400, { rule: 'too-short' }],
      [{ code: 'invitation.enrolment-expired' }, 400, undefined],
      [{ code: 'second-factor.invalid' }, 400, undefined],
      [{ code: 'second-factor.locked', retryAfterSeconds: 300 }, 429, { retryAfterSeconds: 300 }],
      [{ code: 'request.throttled', retryAfterSeconds: 60 }, 429, { retryAfterSeconds: 60 }],
      [{ code: 'request.busy' }, 503, undefined],
      [{ code: 'access.unavailable' }, 503, undefined],
    ] as const) {
      next = err(error);
      const refused = await post('join/complete', COMPLETE_BODY);
      expect([error.code, refused.status]).toEqual([error.code, status]);
      expect(refused.headers['cache-control']).toBe('no-store');
      expect(refused.body).toEqual({
        statusCode: status,
        code: error.code,
        ...(details === undefined ? {} : { details }),
      });
      if ('retryAfterSeconds' in error) {
        expect(refused.headers['retry-after']).toBe(String(error.retryAfterSeconds));
      }
      const text = JSON.stringify(refused.body);
      for (const secret of [START_BODY.code, START_BODY.token, START_BODY.password]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('redeems with the agent session and its CSRF token', async () => {
    await boot();
    next = ok({ agentId: AGENT_ID });
    const session = sessionOf('agent', 1);
    const redeemed = await post('me/redeem', REDEEM_BODY, session);
    expect(redeemed.status).toBe(200);
    expect(redeemed.headers['cache-control']).toBe('no-store');
    expect(redeemed.body).toEqual({ agentId: AGENT_ID });
    expect(calls).toEqual([
      { name: 'redeem', input: REDEEM_BODY, actor: 'authenticated', population: 'agent' },
    ]);

    for (const [error, status] of [
      [{ code: 'agents.already-joined' }, 409],
      [{ code: 'agents.disabled' }, 409],
      [{ code: 'agents.code-rejected' }, 400],
      [{ code: 'access.denied' }, 403],
    ] as const) {
      next = err(error);
      const refused = await post('me/redeem', REDEEM_BODY, session);
      expect([error.code, refused.status]).toEqual([error.code, status]);
    }
  });

  it('refuses the redeem without the CSRF token, and reads no admin session', async () => {
    await boot();
    next = ok({ agentId: AGENT_ID });
    const session = sessionOf('agent', 1);
    expect((await post('me/redeem', REDEEM_BODY, { cookie: session.cookie })).status).toBe(403);
    expect(calls).toEqual([]);
    // An admin cookie on the agent host is not this population's: the use case sees anonymous.
    await post('me/redeem', REDEEM_BODY, sessionOf('admin', 2));
    expect(calls.every((call) => call.actor === 'anonymous')).toBe(true);
  });
});
