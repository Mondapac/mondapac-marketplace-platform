import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testActingAsActor,
  FixedClock,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { SAVED_FILTER_STORE } from '../src/modules/lists/contracts';
import { STORE_SEARCH } from '../src/modules/memberships/application/ports/member-directory';
import { MEMBER_LIST_READER } from '../src/modules/memberships/application/ports/member-list.reader';
import { MEMBER_MOVES_REPOSITORY } from '../src/modules/memberships/application/ports/member-moves.repository';
import { MEMBERS_REPOSITORY } from '../src/modules/memberships/application/ports/members.repository';
import { PLAN_BUILDER_REPOSITORY } from '../src/modules/memberships/application/ports/plan-builder.repository';
import { MembersHarness } from './support/members-harness';
import { AUTHENTICATOR, type Authenticator } from '../src/platform/authz/authenticator';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MemorySavedFilterStore } from './support/lists-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders } from './support/test-config';

// The Members list and its actions over HTTP (build PR 1.2) with the real guards, controller, gate,
// use cases and identity, and the stores in memory: who may read and give, the CSRF token, the fresh
// code of each action, the refusal of an acting-as session, the closed bodies, the names of the
// buyers from identity, the file and the saved filters. The rules are in member-list.spec.ts and
// member-grants.spec.ts, the SQL and the parallel requests in db/memberships.db-spec.ts.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 36_000, absoluteLifetimeSeconds: 72_000 };
const GRANT = 'memberships.member.grant';
const EXPORT = 'memberships.member.export';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ROOT = id<'Account'>(1);
const FINANCE = id<'Account'>(2);
const SARA = id<'Account'>(11);
const ALI = id<'Account'>(12);

describe.each([['AU'], ['ZZ']] as const)(
  'the Members list over HTTP in %s (integration)',
  (code) => {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const fakes = new IdentityFakes();
    const tokens = new RandomSessionTokens();
    const clock = new FixedClock(START);
    const club = new MembersHarness(code);
    let app: NestExpressApplication;

    const seedAccount = (
      account: Id<'Account'>,
      population: 'admin' | 'customer',
      displayName: string,
    ) => {
      const email = `${displayName.toLowerCase().replace(/\W+/g, '-')}@x.test`;
      fakes.seedAccount({
        id: account,
        marketId: code as AccountState['marketId'],
        population,
        email: { typed: email, normalized: email },
        displayName,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    };

    beforeAll(async () => {
      await club.open();
      ({ app } = await createTestApp({
        panelOrigins: true,
        override: (builder) =>
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(clock)
            .overrideProvider(PLAN_BUILDER_REPOSITORY)
            .useValue(club.builder)
            .overrideProvider(MEMBERS_REPOSITORY)
            .useValue(club.members)
            .overrideProvider(MEMBER_LIST_READER)
            .useValue(club.deps.list)
            .overrideProvider(MEMBER_MOVES_REPOSITORY)
            .useValue(club.moves)
            // The store names are in the database.
            .overrideProvider(STORE_SEARCH)
            .useValue(club.deps.storeSearch)
            .overrideProvider(SAVED_FILTER_STORE)
            .useValue(new MemorySavedFilterStore()),
      }));
      await app.get(SeedRoles).execute(testCallContext(market, 'system', 'members-0001'), {});
      for (const [n, account, seedCode] of [
        [1, ROOT, 'platform-administrator'],
        [2, FINANCE, 'finance'],
      ] as const) {
        seedAccount(account, 'admin', `Person ${n}`);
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
        id: id<'SecondFactor'>(150),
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
      seedAccount(SARA, 'customer', 'Sara M.');
      seedAccount(ALI, 'customer', 'Ali');
    });
    afterAll(async () => {
      await app.close();
    });

    let sessions = 200;
    /** The headers of a signed-in admin's panel request, with a fresh code for each of `proofs`. */
    function headersOf(
      account: Id<'Account'>,
      ...proofs: readonly string[]
    ): Record<string, string> {
      const issued = tokens.issue();
      sessions += 1;
      const sessionId = id<'Session'>(sessions);
      void fakes.sessionRepository.add(
        market,
        openSession({
          id: sessionId,
          marketId: code as AccountState['marketId'],
          accountId: account,
          population: 'admin',
          transport: 'cookie',
          lifetime: LIFETIME,
          now: clock.now(),
        }),
        issued.tokenHash,
      );
      for (const action of proofs) {
        fakes.stepUpProofs.set(`${market.marketId}|${sessionId}|${action}`, clock.now());
      }
      return {
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        cookie: `__Host-session-admin-${code}=${issued.token}`,
        'x-csrf-token': csrfTokenFor(issued.token),
      };
    }
    const get = (path: string, headers: Record<string, string>) =>
      request(app.getHttpServer()).get(`/memberships/admin/members${path}`).set(headers);
    const post = (path: string, headers: Record<string, string>, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/memberships/admin/members${path}`)
        .set(headers)
        .send(body);
    const gift = (more: object = {}) => ({
      planId: club.planId('gold'),
      until: '2027-03-24',
      reason: 'Goodwill',
      ...more,
    });

    it('gives a plan with a code of its own each time, and lists the member by name', async () => {
      const root = headersOf(ROOT, GRANT);
      const given = await post(`/${SARA}/grant`, root, gift()).expect(200);
      expect(given.headers['cache-control']).toBe('no-store');
      expect(given.body).toEqual({ moveId: null, moved: 1, skipped: 0, request: null });
      const again = await post(`/${ALI}/grant`, root, gift()).expect(403);
      expect(again.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: GRANT },
      });

      const list = await get('?q=Sara&view=given&page=1&pageSize=25', root).expect(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(list.body).toMatchObject({
        total: 1,
        counts: { all: 1, buyers: 1, given: 1 },
        items: [
          {
            memberId: SARA,
            name: 'Sara M.',
            plan: { key: 'gold' },
            source: 'admin',
            actions: ['view', 'grant', 'pause'],
          },
        ],
      });
      const card = await get(`/${SARA}`, root).expect(200);
      expect(card.body).toMatchObject({
        name: 'Sara M.',
        changes: [{ to: { key: 'gold' }, byAdmin: true }],
        sources: [{ kind: 'admin', reason: 'Goodwill' }],
      });
      await get(`/${ALI}`, root).expect(200);
      await get(`/${id(99)}`, root).expect(404);
    });

    it('previews, makes and undoes a bulk move', async () => {
      const root = headersOf(ROOT);
      const { reason, ...asked } = gift({ memberIds: [ALI] });
      const preview = await post('/bulk-move/preview', root, asked).expect(200);
      expect(preview.body).toMatchObject({
        members: 1,
        up: 1,
        skipped: { paused: 0, hasAsMuch: 0 },
        limit: { perDay: 20 },
        needsReview: false,
      });
      const body = { ...asked, reason };
      await post('/bulk-move', root, body).expect(403);
      const moved = await post('/bulk-move', headersOf(ROOT, GRANT), body).expect(200);
      const { moveId } = moved.body as { moveId: string };
      const moves = await get('/bulk-moves', root).expect(200);
      expect(moves.body).toMatchObject({ moves: [{ id: moveId, members: 1, undoneAt: null }] });
      await post(`/bulk-moves/${moveId}/undo`, root).expect(403);
      const undone = await post(`/bulk-moves/${moveId}/undo`, headersOf(ROOT, GRANT)).expect(200);
      expect(undone.body).toEqual({ undone: 1, left: 0 });
      const twice = await post(`/bulk-moves/${moveId}/undo`, headersOf(ROOT, GRANT)).expect(409);
      expect(twice.body).toMatchObject({ code: 'memberships.move-undone' });
    });

    it('pauses without a code and resumes with one', async () => {
      const root = headersOf(ROOT);
      const programId = club.programId();
      const pause = { programId, paused: true, reason: 'Abuse' };
      await post(`/${SARA}/pause`, root, pause).expect(200, { paused: true });
      const resume = { programId, paused: false };
      const refused = await post(`/${SARA}/pause`, root, resume).expect(403);
      expect(refused.body).toMatchObject({ code: 'second-factor.required' });
      await post(`/${SARA}/pause`, headersOf(ROOT, GRANT), resume).expect(200, { paused: false });
    });

    it('answers a file for a code, with a formula as text', async () => {
      seedAccount(SARA, 'customer', '@SUM(1)');
      await post('/export', headersOf(ROOT), {}).expect(403);
      const file = await post('/export', headersOf(ROOT, EXPORT), {
        view: 'given',
        format: 'csv',
        columns: 'source',
      }).expect(200);
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="members-2026-12-24.csv"',
      );
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.text).toContain("'@SUM(1),Buyer,Gold,Given by an admin");
      seedAccount(SARA, 'customer', 'Sara M.');
    });

    it('saves a filter of the list, for the admin alone and shared', async () => {
      const root = headersOf(ROOT);
      for (const visibility of ['me', 'everyone']) {
        await request(app.getHttpServer())
          .post('/lists/admin/saved-filters')
          .set(root)
          .send({
            listKey: 'admin.memberships.members',
            name: `Given, ${visibility}`,
            visibility,
            payload: { v: 1, view: 'given', filters: {}, sort: 'spend', direction: 'desc' },
          })
          .expect(201);
      }
    });

    it('refuses an admin without the keys, a write without the CSRF token and an unknown field', async () => {
      const finance = headersOf(FINANCE, GRANT, EXPORT);
      for (const path of ['', '/bulk-moves', `/${SARA}`]) await get(path, finance).expect(403);
      const { reason, ...asked } = gift({ memberIds: [ALI] });
      const writes: readonly (readonly [string, object])[] = [
        [`/${ALI}/grant`, gift()],
        [`/${ALI}/pause`, { programId: club.programId(), paused: true, reason: 'x' }],
        ['/bulk-move/preview', asked],
        ['/bulk-move', { ...asked, reason }],
        [`/bulk-moves/${id(5)}/undo`, {}],
        ['/export', {}],
      ];
      for (const [path, body] of writes) {
        await post(path, finance, body).expect(403);
        const noToken = headersOf(ROOT, GRANT, EXPORT);
        delete noToken['x-csrf-token'];
        await post(path, noToken, body).expect(403);
        const stray = await post(path, headersOf(ROOT, GRANT, EXPORT), { ...body, stray: 1 });
        expect([path, stray.status]).toEqual([path, 400]);
        expect(stray.body).toMatchObject({
          details: { fields: [{ path: 'stray', code: 'unknown-field' }] },
        });
      }
      await get('?stray=1', headersOf(ROOT)).expect(400);
      await get('?page=x', headersOf(ROOT)).expect(400);
    });

    it('refuses an acting-as session, proof or not', async () => {
      const root = headersOf(ROOT, GRANT, EXPORT);
      const authenticator = app.get<Authenticator>(AUTHENTICATOR);
      const real = authenticator.authenticate.bind(authenticator);
      const spy = jest.spyOn(authenticator, 'authenticate').mockImplementation(async (m, c) => {
        const result = await real(m, c);
        return result.ok ? ok(testActingAsActor(m, result.value)) : result;
      });
      try {
        for (const path of [
          `/${ALI}/grant`,
          `/${ALI}/pause`,
          '/bulk-move/preview',
          '/bulk-move',
          `/bulk-moves/${id(5)}/undo`,
          '/export',
        ]) {
          const refused = await post(path, root, gift());
          expect([path, refused.status]).toEqual([path, 401]);
        }
        expect((await get('', root)).status).toBe(401);
      } finally {
        spy.mockRestore();
      }
    });
  },
);
