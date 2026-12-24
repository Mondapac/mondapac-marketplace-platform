import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { PLAN_BUILDER_REPOSITORY } from '../src/modules/memberships/application/ports/plan-builder.repository';
import { InMemoryPlanBuilder } from '../src/modules/memberships/application/testing/in-memory-plan-builder';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders } from './support/test-config';

// The plan builder's admin routes over HTTP (ADR-0063, build PR 0.1) with the real guards, controller,
// gate and use cases, and the plan store in memory: who may read and draft, the CSRF token, the
// closed body, the answers of a new program, a new plan and a saved draft, and the stale save.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ROOT = id<'Account'>(1);
const FINANCE = id<'Account'>(2);

describe('the plan builder over HTTP (integration)', () => {
  const code = 'ZZ';
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const clock = new FixedClock(START);
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(PLAN_BUILDER_REPOSITORY)
          .useValue(new InMemoryPlanBuilder()),
    }));
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'plans-0001'), {});
    for (const [n, account, seedCode] of [
      [1, ROOT, 'platform-administrator'],
      [2, FINANCE, 'finance'],
    ] as const) {
      const email = `admin${n}@x.test`;
      fakes.seedAccount({
        id: account,
        marketId: code as AccountState['marketId'],
        population: 'admin',
        email: { typed: email, normalized: email },
        displayName: `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(100 + n),
        marketId: code as AccountState['marketId'],
        accountId: account,
        roleId: [...fakes.roles.values()].find(
          (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
        )!.id,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
  });
  afterAll(async () => {
    await app.close();
  });

  let sessions = 200;
  /** The headers of a signed-in admin's panel request. */
  function headersOf(account: Id<'Account'>): Record<string, string> {
    const issued = tokens.issue();
    sessions += 1;
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(sessions),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const send = (
    method: 'get' | 'post' | 'put',
    path: string,
    headers: Record<string, string>,
    body?: object,
  ) => {
    const call = request(app.getHttpServer())[method](`/memberships/admin/${path}`).set(headers);
    return body === undefined ? call : call.send(body);
  };
  const CLUB = { key: 'buyer-club', name: 'Buyer club', audience: 'buyer' };

  it('adds a program and a plan, saves its draft once per version, and reads them back', async () => {
    const root = headersOf(ROOT);
    const program = await send('post', 'programs', root, CLUB).expect(200);
    expect(program.headers['cache-control']).toBe('no-store');
    expect(program.body).toMatchObject({ ...CLUB, status: 'off', plans: [] });
    const { id: programId } = program.body as { id: string };

    const plan = await send('post', `programs/${programId}/plans`, root, {
      key: 'gold',
      name: 'Gold',
    }).expect(200);
    const made = plan.body as { id: string; draft: { version: number; content: object } };
    expect(plan.body).toMatchObject({ name: 'Gold', rank: 1, isDefault: true, live: null });

    const body = { version: made.draft.version, content: made.draft.content };
    const saved = await send('put', `plans/${made.id}/draft`, root, body).expect(200);
    expect(saved.body).toMatchObject({ draft: { version: 2, content: made.draft.content } });
    const stale = await send('put', `plans/${made.id}/draft`, root, body).expect(409);
    expect(stale.body).toMatchObject({ code: 'memberships.conflict' });

    const read = await send('get', `programs/${programId}`, root).expect(200);
    expect(read.body).toMatchObject({ plans: [saved.body] });
    const list = await send('get', 'programs', root).expect(200);
    expect(list.body).toMatchObject({
      programs: [
        { key: 'buyer-club', plans: [{ name: 'Gold', liveNumber: null, hasDraft: true }] },
      ],
    });
  });

  it('answers the library', async () => {
    const answer = await send('get', 'library', headersOf(ROOT)).expect(200);
    expect(answer.body).toMatchObject({
      currency: 'JPY',
      benefits: expect.arrayContaining([
        expect.objectContaining({ key: 'assistant.seller', state: 'available' }),
      ]) as unknown,
    });
  });

  it('refuses an admin without the keys, a write without the CSRF token and an unknown field', async () => {
    const finance = headersOf(FINANCE);
    for (const path of ['programs', 'library']) await send('get', path, finance).expect(403);
    await send('post', 'programs', finance, { ...CLUB, key: 'other' }).expect(403);
    const noToken = headersOf(ROOT);
    delete noToken['x-csrf-token'];
    await send('post', 'programs', noToken, { ...CLUB, key: 'other' }).expect(403);
    const refused = await send('post', 'programs', headersOf(ROOT), {
      ...CLUB,
      key: 'other',
      status: 'on',
    }).expect(400);
    expect(refused.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'status', code: 'unknown-field' }] },
    });
  });
});
