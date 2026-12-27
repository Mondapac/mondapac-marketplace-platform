import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { PLAN_BUILDER_REPOSITORY } from '../src/modules/memberships/application/ports/plan-builder.repository';
import { MEMBERS_REPOSITORY } from '../src/modules/memberships/application/ports/members.repository';
import { NOTICE_PERIOD } from '../src/modules/memberships/application/ports/notice-period';
import { PLAN_SCHEDULES_REPOSITORY } from '../src/modules/memberships/application/ports/plan-schedules.repository';
import { InMemoryMembers } from '../src/modules/memberships/application/testing/in-memory-members';
import { InMemoryPlanSchedules } from '../src/modules/memberships/application/testing/in-memory-plan-schedules';
import { SYSTEM_REQUEST_RECORDER } from '../src/modules/system-requests';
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
// closed body, the answers of a new program, a new plan and a saved draft, and the stale save. Then
// publishing (build PR 0.4): the two-step code, the schedule, the versions, the estimate and the switch.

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
          .useValue(new InMemoryPlanBuilder())
          .overrideProvider(PLAN_SCHEDULES_REPOSITORY)
          .useValue(new InMemoryPlanSchedules())
          .overrideProvider(NOTICE_PERIOD)
          .useValue({ days: () => Promise.resolve(30) })
          .overrideProvider(MEMBERS_REPOSITORY)
          .useValue(new InMemoryMembers())
          .overrideProvider(SYSTEM_REQUEST_RECORDER)
          .useValue({
            openReview: () => Promise.resolve(ok({ id: id<'SystemRequest'>(900), number: 7 })),
            areaPolicy: () => Promise.resolve({ enabled: true, risk: 'high' }),
          }),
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
    fakes.factors.set(ROOT, {
      id: id<'SecondFactor'>(0xf301),
      marketId: code as AccountState['marketId'],
      accountId: ROOT,
      state: 'active',
      secretCiphertext: 'sealed',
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
  /** Gives the newest session a fresh two-step code. */
  const withCode = () =>
    fakes.stepUpProofs.set(
      `${code}|${id<'Session'>(sessions)}|memberships.plan.change`,
      clock.now(),
    );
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

  describe('publishing', () => {
    /** A program with one plan that has a draft. */
    const newPlan = async (key: string) => {
      const root = headersOf(ROOT);
      const program = await send('post', 'programs', root, {
        key,
        name: key,
        audience: 'buyer',
      }).expect(200);
      const { id: programId } = program.body as { id: string };
      const plan = await send('post', `programs/${programId}/plans`, root, {
        key: 'gold',
        name: 'Gold',
      }).expect(200);
      const { id: planId, draft } = plan.body as {
        id: string;
        draft: { version: number; content: Record<string, unknown> };
      };
      return { root, programId, planId, draft };
    };

    it('publishes with a fresh code, shows the versions and goes back to one as a draft', async () => {
      const { root, planId, draft } = await newPlan('publish-now');
      const check = await send('get', `plans/${planId}/publish-check`, root).expect(200);
      expect(check.headers['cache-control']).toBe('no-store');
      expect(check.body).toMatchObject({
        draftVersion: draft.version,
        baseNumber: null,
        members: 0,
        schedule: null,
      });

      const body = { draftVersion: draft.version, reason: 'First version' };
      const noCode = await send('post', `plans/${planId}/publish`, root, body).expect(403);
      expect(noCode.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: 'memberships.plan.change' },
      });
      withCode();
      const done = await send('post', `plans/${planId}/publish`, root, body).expect(200);
      expect(done.body).toEqual({ publishedNumber: 1, schedule: null, request: null });
      // Sent again: the draft is gone.
      await send('post', `plans/${planId}/publish`, root, body).expect(409);

      const versions = await send('get', `plans/${planId}/versions`, root).expect(200);
      expect(versions.body).toMatchObject({
        liveNumber: 1,
        draftId: null,
        draftVersion: 0,
        versions: [{ number: 1, reason: 'First version', publishedByAccountId: ROOT }],
      });
      const [first] = (versions.body as { versions: { id: string }[] }).versions;
      const path = `versions/${first!.id}/restore`;
      const restored = await send('post', path, root, { draftVersion: 0 }).expect(200);
      expect(restored.body).toMatchObject({ draft: { basedOnNumber: 1, content: draft.content } });
      const again = await send('get', `plans/${planId}/versions`, root).expect(200);
      const { draftId } = again.body as { draftId: string };
      const query = `versions/compare?a=${first!.id}&b=${draftId}`;
      const compared = await send('get', query, root).expect(200);
      expect(compared.body).toMatchObject({ planId, a: { number: 1 }, changes: [] });
      await send('get', `${query}&c=1`, root).expect(400);
    });

    it('waits for a start, and is taken back before it', async () => {
      const { root, planId, draft } = await newPlan('publish-later');
      withCode();
      const waits = await send('post', `plans/${planId}/publish`, root, {
        draftVersion: draft.version,
        startsAt: '2027-02-01T00:00',
        reason: 'February',
      }).expect(200);
      expect(waits.body).toMatchObject({ publishedNumber: null, schedule: { state: 'scheduled' } });
      const { schedule } = waits.body as { schedule: { id: string } };
      const path = `plans/${planId}/schedule/cancel`;
      await send('post', path, root, { scheduleId: schedule.id }).expect(204);
      const late = await send('post', path, root, { scheduleId: schedule.id }).expect(409);
      expect(late.body).toMatchObject({ code: 'memberships.conflict' });
    });

    it('estimates from the numbers sent, and turns a program on and off with a code', async () => {
      const { root, planId, programId, draft } = await newPlan('switched');
      const estimate = await send('post', `plans/${planId}/estimate`, root, {
        assumptions: {
          members: 10,
          ordersPerMonth: 2,
          averageOrderMinor: 10_000,
          deliveryCostMinor: 1_200,
          commissionBps: 1_500,
        },
      }).expect(200);
      expect(estimate.body).toMatchObject({
        currency: 'JPY',
        draft: { commissionMinor: 3_000 },
        live: null,
      });

      withCode();
      await send('post', `plans/${planId}/publish`, root, {
        draftVersion: draft.version,
        reason: 'First version',
      }).expect(200);
      const read = await send('get', `programs/${programId}`, root).expect(200);
      const { version } = read.body as { version: number };
      const on = { status: 'on', version, reason: 'Open' };
      // The code of the publish is spent.
      await send('post', `programs/${programId}/status`, root, on).expect(403);
      withCode();
      const opened = await send('post', `programs/${programId}/status`, root, on).expect(200);
      expect(opened.body).toMatchObject({ status: 'on', request: { number: 7 } });
      withCode();
      const closed = await send('post', `programs/${programId}/status`, root, {
        ...on,
        status: 'off',
        version: (opened.body as { version: number }).version,
      }).expect(200);
      expect(closed.body).toMatchObject({ status: 'off', request: null });
    });

    it('refuses finance, no session, no CSRF token, another body type and bad input', async () => {
      const { root, planId, programId, draft } = await newPlan('refusals');
      const finance = headersOf(FINANCE);
      const body = { draftVersion: draft.version, reason: 'No' };
      const status = { status: 'on', version: 1, reason: 'No' };
      const writes = [
        [`plans/${planId}/publish`, body],
        [`plans/${planId}/schedule/cancel`, { scheduleId: planId }],
        [`plans/${planId}/estimate`, { assumptions: {} }],
        [`versions/${planId}/restore`, { draftVersion: 0 }],
        [`programs/${programId}/status`, status],
      ] as const;
      const noToken = { ...root };
      delete noToken['x-csrf-token'];
      const noSession = { ...root };
      delete noSession['cookie'];
      withCode();
      for (const [path, sent] of writes) {
        await send('post', path, finance, sent).expect(403);
        await send('post', path, noToken, sent).expect(403);
        await send('post', path, noSession, sent).expect(401);
        await send('post', path, root, { ...sent, extra: 1 }).expect(400);
        await request(app.getHttpServer())
          .post(`/memberships/admin/${path}`)
          .set({ ...root, 'content-type': 'text/plain' })
          .send('x')
          .expect(415);
      }
      for (const path of ['publish-check', 'versions'])
        await send('get', `plans/${planId}/${path}`, finance).expect(403);

      const root2 = headersOf(ROOT);
      withCode();
      const early = await send('post', `plans/${planId}/publish`, root2, {
        ...body,
        startsAt: 'tomorrow',
      }).expect(400);
      expect(early.body).toMatchObject({
        details: { fields: [expect.objectContaining({ path: 'startsAt' })] },
      });
    });

    it('refuses a draft with an unknown field or a key of the language itself', async () => {
      const { root, planId, draft } = await newPlan('bad-content');
      const save = (content: unknown) =>
        request(app.getHttpServer())
          .put(`/memberships/admin/plans/${planId}/draft`)
          .set({ ...root, 'content-type': 'application/json' })
          .send(JSON.stringify({ version: draft.version, content }));
      await save({ ...draft.content, extra: 1 }).expect(400);
      await save({
        ...draft.content,
        benefits: [{ key: '__proto__', value: {} }],
      }).expect(400);
      await save({
        ...draft.content,
        benefits: [{ key: 'constructor', value: {} }],
      }).expect(400);
    });
  });
});
