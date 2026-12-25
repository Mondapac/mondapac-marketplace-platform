import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { StaleAggregateError } from '../src/platform/unit-of-work/errors';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { withRoleLimit } from './support/role-limits';
import { STEP_UP_CONSUMER_SOURCE, STEP_UP_SOURCE, type StepUpRefusal } from '../src/platform/authz';
import { FakeStepUp } from './support/step-up-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The role editor over HTTP, both scopes (identity design 5.3, 8.6; slice 10): create, edit and
// delete with the real guards, controllers, gate and use cases, identity's database ports as
// in-memory fakes and a fixed clock. Sessions are seeded into the fake store.

/** A reviewed write's answer (Admin Inbox › System requests). */
type Reviewed = { code: string; request: unknown; review: unknown };

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CANARY = 'Canary Role Name 7c41';

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xa000 + n)}`);
const ROOT = accountId(1);
const VIEWER = accountId(2);
const CUSTOMER = accountId(3);
const OWNER = accountId(4);
const MANAGER = accountId(5);
const SELLER_ID = id<'Seller'>('01990000-0000-7000-8000-00000000b001');
const OTHER_SELLER_ID = id<'Seller'>('01990000-0000-7000-8000-00000000b002');
const OTHER_ROLE = id<'Role'>('01990000-0000-7000-8000-00000000c901');

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('role editor over HTTP (integration, slice 10)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  const http = () => request(app.getHttpServer());

  async function boot(
    options: {
      limit?: number | null;
      env?: Record<string, string>;
      stepUp?: (context: CallContext, actionKey: string) => Promise<Result<void, StepUpRefusal>>;
    } = {},
  ) {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info', ...options.env },
      panelOrigins: true,
      override: (builder) => {
        const built = fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(STEP_UP_SOURCE)
          .useValue({ check: options.stepUp ?? (() => Promise.resolve(ok(undefined))) })
          // The platform role changes also spend an admin proof in their unit (#491).
          .overrideProvider(STEP_UP_CONSUMER_SOURCE)
          .useValue(new FakeStepUp());
        return options.limit === undefined ? built : withRoleLimit(built, options.limit);
      },
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, scope: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === scope && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'editor-0001'), {});
    const marketId = code as AccountState['marketId'];
    const account = (n: number, idOf: Id<'Account'>, population: AccountState['population']) =>
      fakes.seedAccount({
        id: idOf,
        marketId,
        population,
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: population === 'customer' ? null : `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    const assign = (n: number, idOf: Id<'Account'>, roleId: Id<'Role'>) =>
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe100 + n)}`),
        marketId,
        accountId: idOf,
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    account(1, ROOT, 'admin');
    assign(1, ROOT, roleOf(code, 'platform', 'platform-administrator'));
    account(2, VIEWER, 'admin');
    assign(2, VIEWER, roleOf(code, 'platform', 'viewer'));
    account(3, CUSTOMER, 'customer');
    fakes.seedSellerAccess({
      sellerId: SELLER_ID,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 1,
      createdAt: START,
    });
    for (const [n, idOf, seedCode] of [
      [4, OWNER, 'seller-owner'],
      [5, MANAGER, 'store-manager'],
    ] as const) {
      account(n, idOf, 'seller');
      fakes.seedMembership({
        id: id<'SellerMembership'>(`01990000-0000-7000-8000-${n12(0xe000 + n)}`),
        marketId,
        accountId: idOf,
        sellerId: SELLER_ID,
        state: 'active',
        removedAt: null,
        version: 1,
        createdAt: START,
      });
      assign(n, idOf, roleOf(code, 'seller', seedCode));
    }
    // Another seller's custom role: never visible to or editable by SELLER_ID.
    fakes.seedRole({
      id: OTHER_ROLE,
      marketId,
      scope: 'seller',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: OTHER_SELLER_ID,
      name: 'Other shop role',
      permissionKeys: ['identity.team-member.view'],
      version: 1,
      createdAt: START,
    });
  }

  let sessions = 0;
  function sessionOf(
    code: string,
    account: Id<'Account'>,
    population: 'admin' | 'seller' | 'customer',
  ) {
    const issued = tokens.issue();
    sessions += 1;
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(`01990000-0000-7000-8000-${n12(0xf100 + sessions)}`),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population,
        sellerId: population === 'seller' ? SELLER_ID : null,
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

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    code: string,
    scope: 'admin' | 'seller',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ) => {
    const pending = http()
      [method](`/identity/${scope}/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, scope), ...headers });
    return body === undefined ? pending : pending.send(body as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    sessions = 0;
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the eight routes in OpenAPI', async () => {
    await boot({ limit: 5, env: { API_DOCS_ENABLED: 'true' } });

    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };

    expect(Object.keys(document.paths['/identity/admin/roles'] ?? {}).sort()).toEqual([
      'get',
      'post',
    ]);
    expect(Object.keys(document.paths['/identity/admin/roles/{roleId}'] ?? {}).sort()).toEqual([
      'delete',
      'put',
    ]);
    expect(Object.keys(document.paths['/identity/seller/roles'] ?? {}).sort()).toEqual([
      'get',
      'post',
    ]);
    expect(Object.keys(document.paths['/identity/seller/team-access-update'] ?? {}).sort()).toEqual(
      ['get', 'post'],
    );
    expect(Object.keys(document.paths['/identity/seller/roles/{roleId}'] ?? {}).sort()).toEqual([
      'delete',
      'put',
    ]);
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('creates a platform and a seller role with the Market limits as configured (no override)', async () => {
      await boot();
      await seeded(code);

      const platform = await call('post', code, 'admin', 'roles', sessionOf(code, ROOT, 'admin'), {
        name: 'Platform custom',
        permissionKeys: ['identity.platform-role.view'],
      });
      const seller = await call('post', code, 'seller', 'roles', sessionOf(code, OWNER, 'seller'), {
        name: 'Seller custom',
        permissionKeys: [],
      });

      expect([platform.status, seller.status]).toEqual([201, 201]);
    });

    it('platform: an edit takes a note and answers its review where people is reviewed', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      fakes.review.review('people', 'high');
      const root = sessionOf(code, ROOT, 'admin');
      // A creation is reviewed too (owner decision of 18 Nov 2026): it needs a note.
      // The fakes keep no rollback: the refused try uses another name (test/db/people-review shows
      // its unit keeps nothing).
      const unnoted = await call('post', code, 'admin', 'roles', root, {
        name: 'Unnoted',
        permissionKeys: ['identity.platform-role.view'],
      });
      expect([unnoted.status, (unnoted.body as Reviewed).code]).toEqual([400, 'validation.failed']);
      const badCreateNote = await call('post', code, 'admin', 'roles', root, {
        name: 'Reviewed',
        permissionKeys: ['identity.platform-role.view'],
        note: 7,
      });
      expect([badCreateNote.status, (badCreateNote.body as Reviewed).code]).toEqual([
        400,
        'validation.failed',
      ]);
      const created = await call('post', code, 'admin', 'roles', root, {
        name: 'Reviewed',
        permissionKeys: ['identity.platform-role.view'],
        note: 'A role for the support desk',
      });
      const roleId = (created.body as { roleId: string }).roleId;
      expect([created.status, created.body]).toEqual([
        201,
        { code: 'role.created', roleId, request: { id: expect.any(String) as string, number: 1 } },
      ]);
      const listed = await call('get', code, 'admin', 'roles', root);
      expect((listed.body as { review: unknown }).review).toEqual({ reviewed: true, risk: 'high' });

      const body = {
        name: 'Reviewed',
        permissionKeys: ['identity.platform-role.view', 'identity.admin-account.view'],
        expectedVersion: 1,
      };
      const badNote = await call('put', code, 'admin', `roles/${roleId}`, root, {
        ...body,
        note: ['x'],
      });
      expect([badNote.status, (badNote.body as Reviewed).code]).toEqual([400, 'validation.failed']);
      const edited = await call('put', code, 'admin', `roles/${roleId}`, root, {
        ...body,
        note: 'Needs the team list',
      });
      expect([edited.status, edited.body]).toEqual([
        200,
        { code: 'role.updated', roleId, request: { id: expect.any(String) as string, number: 2 } },
      ]);
      // Without a note the edit is refused (its unit keeps nothing: test/db/people-review).
      const noNote = await call('put', code, 'admin', `roles/${roleId}`, root, {
        name: 'Reviewed',
        permissionKeys: ['identity.platform-role.view'],
        expectedVersion: 2,
      });
      expect([noNote.status, (noNote.body as Reviewed).code]).toEqual([400, 'validation.failed']);
      expect(fakes.review.opened).toMatchObject([
        {
          area: 'people',
          subjectKind: 'identity.platform-role-creation',
          subjectRef: roleId,
          before: { exists: false },
          after: {
            exists: true,
            name: 'Reviewed',
            permissionKeys: ['identity.platform-role.view'],
          },
          risk: 'high',
          note: 'A role for the support desk',
        },
        {
          area: 'people',
          subjectKind: 'identity.platform-role',
          subjectRef: roleId,
          risk: 'high',
          note: 'Needs the team list',
        },
      ]);
      // A delete waits for approval: 202 with the request, the role stays; one waits per role.
      const current = (
        (await call('get', code, 'admin', 'roles', root)).body as {
          items: { roleId: string; version: number; permissionKeys: string[] }[];
        }
      ).items.find((item) => item.roleId === roleId)!;
      const unnotedDelete = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: current.version,
      });
      expect([unnotedDelete.status, (unnotedDelete.body as Reviewed).code]).toEqual([
        400,
        'validation.failed',
      ]);
      const proposed = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: current.version,
        note: 'Support moved to the new desk',
      });
      expect([proposed.status, proposed.body]).toEqual([
        202,
        {
          code: 'role.delete-requested',
          roleId,
          request: { id: expect.any(String) as string, number: 3 },
        },
      ]);
      expect(fakes.review.proposed).toMatchObject([
        {
          area: 'people',
          subjectKind: 'identity.platform-role-deletion',
          subjectRef: roleId,
          before: {
            name: 'Reviewed',
            permissionKeys: current.permissionKeys,
            version: current.version,
          },
          after: { action: 'delete' },
          risk: 'high',
        },
      ]);
      const again = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: current.version,
        note: 'Again',
      });
      expect([again.status, again.body]).toMatchObject([
        409,
        { code: 'system-requests.already-pending', details: { pendingNumber: 3 } },
      ]);
      const still = await call('get', code, 'admin', 'roles', root);
      expect(
        (still.body as { items: { roleId: string }[] }).items.some(
          (item) => item.roleId === roleId,
        ),
      ).toBe(true);
      // Seller roles are not reviewed: their catalogue carries no review.
      const seller = await call('get', code, 'seller', 'roles', sessionOf(code, OWNER, 'seller'));
      expect((seller.body as { review?: unknown }).review).toBeUndefined();
    });

    it('platform: creates, lists with the name, edits and deletes a custom role; logs no name', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const root = sessionOf(code, ROOT, 'admin');

      const created = await call('post', code, 'admin', 'roles', root, {
        name: CANARY,
        permissionKeys: ['identity.platform-role.view', 'identity.admin-account.invite'],
      });
      expect(created.status).toBe(201);
      const roleId = (created.body as { roleId: string }).roleId;
      expect(created.body).toEqual({ code: 'role.created', roleId, request: null });

      const listed = await call('get', code, 'admin', 'roles', root);
      const mine = (listed.body as { items: { roleId: string; name: string | null }[] }).items.find(
        (item) => item.roleId === roleId,
      )!;
      expect(mine).toMatchObject({
        name: CANARY,
        kind: 'custom',
        permissionCount: 2,
        actions: { edit: { allowed: true, code: null }, delete: { allowed: true, code: null } },
      });

      expect(mine).toMatchObject({ version: 1 });
      const edited = await call('put', code, 'admin', `roles/${roleId}`, root, {
        name: 'Renamed',
        permissionKeys: ['identity.platform-role.view'],
        expectedVersion: 1,
      });
      expect([edited.status, edited.body]).toEqual([
        200,
        { code: 'role.updated', roleId, request: null },
      ]);

      // The tab that still holds version 1 is stale on both verbs; the read now says 2.
      const staleEdit = await call('put', code, 'admin', `roles/${roleId}`, root, {
        name: 'Late',
        permissionKeys: [],
        expectedVersion: 1,
      });
      expect([staleEdit.status, (staleEdit.body as { code: string }).code]).toEqual([
        409,
        'conflict.stale',
      ]);
      const staleDelete = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: 1,
      });
      expect([staleDelete.status, (staleDelete.body as { code: string }).code]).toEqual([
        409,
        'conflict.stale',
      ]);
      const reread = await call('get', code, 'admin', 'roles', root);
      expect(
        (reread.body as { items: { roleId: string; version: number }[] }).items.find(
          (item) => item.roleId === roleId,
        )!.version,
      ).toBe(2);

      const removed = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: 2,
      });
      expect([removed.status, removed.body]).toEqual([
        200,
        { code: 'role.deleted', roleId, request: null },
      ]);

      const correlationId = created.headers['x-correlation-id'] as string;
      expect(logLines.find((l) => l.msg === 'identity.admin-create-role')).toMatchObject({
        outcome: 'role.created',
        marketId: code,
        correlationId,
      });
      expect(JSON.stringify(logLines)).not.toContain('Canary');
      expect(JSON.stringify(fakes.events)).not.toContain('Canary');
      expect(JSON.stringify(fakes.audits)).not.toContain('Canary');
    });

    it('platform: maps the refusals to their statuses', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const root = sessionOf(code, ROOT, 'admin');
      const body = { name: 'Taken', permissionKeys: [] };
      const first = await call('post', code, 'admin', 'roles', root, body);
      const roleId = (first.body as { roleId: string }).roleId;
      const system = roleOf(code, 'platform', 'platform-administrator');
      const otherMarket = TEST_MARKETS.find((m) => m !== code)!;
      const FOREIGN_MARKET_ROLE = id<'Role'>('01990000-0000-7000-8000-00000000c902');
      fakes.seedRole({
        id: FOREIGN_MARKET_ROLE,
        marketId: otherMarket as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Foreign market role',
        permissionKeys: [],
        version: 1,
        createdAt: START,
      });

      const cases: [string, () => request.Test, number, string][] = [
        [
          'name taken',
          () => call('post', code, 'admin', 'roles', root, body),
          409,
          'role.name-taken',
        ],
        [
          'unknown key',
          () =>
            call('post', code, 'admin', 'roles', root, { name: 'N', permissionKeys: ['x.y.z'] }),
          400,
          'validation.failed',
        ],
        [
          'unknown field',
          () => call('post', code, 'admin', 'roles', root, { ...body, sellerId: SELLER_ID }),
          400,
          'validation.failed',
        ],
        [
          'keys not an array',
          () => call('post', code, 'admin', 'roles', root, { name: 'N', permissionKeys: 'a' }),
          400,
          'validation.failed',
        ],
        [
          'seeded role',
          () =>
            call('put', code, 'admin', `roles/${system}`, root, { ...body, expectedVersion: 1 }),
          409,
          'role.read-only',
        ],
        [
          'edit without a version',
          () => call('put', code, 'admin', `roles/${roleId}`, root, body),
          400,
          'validation.failed',
        ],
        [
          'edit with a text version',
          () =>
            call('put', code, 'admin', `roles/${roleId}`, root, { ...body, expectedVersion: '1' }),
          400,
          'validation.failed',
        ],
        [
          'edit with version zero',
          () =>
            call('put', code, 'admin', `roles/${roleId}`, root, { ...body, expectedVersion: 0 }),
          400,
          'validation.failed',
        ],
        [
          'delete without a body',
          () => call('delete', code, 'admin', `roles/${roleId}`, root),
          400,
          'validation.failed',
        ],
        [
          'delete without a version',
          () => call('delete', code, 'admin', `roles/${roleId}`, root, {}),
          400,
          'validation.failed',
        ],
        [
          'delete with a fractional version',
          () => call('delete', code, 'admin', `roles/${roleId}`, root, { expectedVersion: 1.5 }),
          400,
          'validation.failed',
        ],
        [
          'create may not carry a version',
          () => call('post', code, 'admin', 'roles', root, { ...body, expectedVersion: 1 }),
          400,
          'validation.failed',
        ],
        [
          'malformed id',
          () => call('delete', code, 'admin', 'roles/not-an-id', root, { expectedVersion: 1 }),
          404,
          'role.unknown',
        ],
        [
          'a seller role',
          () => call('delete', code, 'admin', `roles/${OTHER_ROLE}`, root, { expectedVersion: 1 }),
          404,
          'role.unknown',
        ],
        [
          'malformed id, wrong version',
          () => call('delete', code, 'admin', 'roles/not-an-id', root, { expectedVersion: 99 }),
          404,
          'role.unknown',
        ],
        [
          'a seller role, wrong version',
          () => call('delete', code, 'admin', `roles/${OTHER_ROLE}`, root, { expectedVersion: 99 }),
          404,
          'role.unknown',
        ],
        [
          'a seller role edited, wrong version',
          () =>
            call('put', code, 'admin', `roles/${OTHER_ROLE}`, root, {
              ...body,
              expectedVersion: 99,
            }),
          404,
          'role.unknown',
        ],
        [
          'another Market’s role, wrong version (delete)',
          () =>
            call('delete', code, 'admin', `roles/${FOREIGN_MARKET_ROLE}`, root, {
              expectedVersion: 99,
            }),
          404,
          'role.unknown',
        ],
        [
          'another Market’s role, wrong version (edit)',
          () =>
            call('put', code, 'admin', `roles/${FOREIGN_MARKET_ROLE}`, root, {
              ...body,
              expectedVersion: 99,
            }),
          404,
          'role.unknown',
        ],
        [
          'viewer lacks the key',
          () =>
            call('delete', code, 'admin', `roles/${roleId}`, sessionOf(code, VIEWER, 'admin'), {
              expectedVersion: 1,
            }),
          403,
          'access.denied',
        ],
      ];
      for (const [name, pending, status, errorCode] of cases) {
        const response = await pending();
        expect([name, response.status, (response.body as { code: string }).code]).toEqual([
          name,
          status,
          errorCode,
        ]);
      }
      const json = await http()
        .post('/identity/admin/roles')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...root })
        .type('text/plain')
        .send('{}');
      expect(json.status).toBe(415);
    });

    it('delete: refuses a malformed version body on both routes, and needs the CSRF token', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const root = sessionOf(code, ROOT, 'admin');
      const owner = sessionOf(code, OWNER, 'seller');
      const made = await call('post', code, 'admin', 'roles', root, {
        name: 'Doomed',
        permissionKeys: [],
      });
      const adminRole = (made.body as { roleId: string }).roleId;
      const madeSeller = await call('post', code, 'seller', 'roles', owner, {
        name: 'Doomed',
        permissionKeys: [],
      });
      const sellerRole = (madeSeller.body as { roleId: string }).roleId;

      for (const [scope, session, roleId] of [
        ['admin', root, adminRole],
        ['seller', owner, sellerRole],
      ] as const) {
        const path = `roles/${roleId}`;
        const textPlain = await http()
          .delete(`/identity/${scope}/${path}`)
          .set({ 'x-market-id': code, ...panelHeaders(code, scope), ...session })
          .type('text/plain')
          .send('{"expectedVersion":1}');
        expect([scope, 'text', textPlain.status]).toEqual([scope, 'text', 415]);
        const bodies: [string, unknown][] = [
          ['array', [{ expectedVersion: 1 }]],
          ['unknown field', { expectedVersion: 1, extra: true }],
          ['null', { expectedVersion: null }],
          ['2^53', { expectedVersion: 2 ** 53 }],
          ['2^53 + 2', { expectedVersion: 2 ** 53 + 2 }],
        ];
        for (const [label, body] of bodies) {
          const response = await call('delete', code, scope, path, session, body);
          expect([scope, label, response.status, (response.body as { code: string }).code]).toEqual(
            [scope, label, 400, 'validation.failed'],
          );
        }
        const noCsrf = await call(
          'delete',
          code,
          scope,
          path,
          { cookie: session.cookie },
          {
            expectedVersion: 1,
          },
        );
        expect([scope, noCsrf.status, noCsrf.body]).toEqual([
          scope,
          403,
          { statusCode: 403, code: 'request.csrf' },
        ]);
      }
      // None of it deleted anything.
      expect(fakes.roles.get(adminRole as Id<'Role'>)).toBeDefined();
      expect(fakes.roles.get(sellerRole as Id<'Role'>)).toBeDefined();
    });

    it('platform: needs the CSRF token, the right session population and, for each, no session', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const root = sessionOf(code, ROOT, 'admin');
      const body = { name: 'N', permissionKeys: [] };

      const noCsrf = await call('post', code, 'admin', 'roles', { cookie: root.cookie }, body);
      expect([noCsrf.status, noCsrf.body]).toEqual([
        403,
        { statusCode: 403, code: 'request.csrf' },
      ]);
      expect((await call('post', code, 'admin', 'roles', {}, body)).status).toBe(401);
      expect(
        (await call('post', code, 'admin', 'roles', sessionOf(code, CUSTOMER, 'customer'), body))
          .status,
      ).toBe(401);
      expect(
        (await call('post', code, 'admin', 'roles', sessionOf(code, OWNER, 'seller'), body)).status,
      ).toBe(401);
      expect([...fakes.roles.values()].some((r) => r.kind === 'custom' && r.name === 'N')).toBe(
        false,
      );
    });

    it('seller: the owner creates, edits and deletes a role for its own shop; staff cannot', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const owner = sessionOf(code, OWNER, 'seller');

      const created = await call('post', code, 'seller', 'roles', owner, {
        name: 'Packers',
        permissionKeys: ['identity.team-member.view'],
      });
      expect(created.status).toBe(201);
      const roleId = (created.body as { roleId: string }).roleId;
      expect(fakes.roles.get(roleId as Id<'Role'>)).toMatchObject({
        scope: 'seller',
        sellerId: SELLER_ID,
        marketId: code,
      });

      const listed = await call('get', code, 'seller', 'roles', owner);
      const ids = (listed.body as { items: { roleId: string }[] }).items.map((i) => i.roleId);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(ids).toContain(roleId);
      expect(ids).not.toContain(OTHER_ROLE);

      const protectedKey = await call('post', code, 'seller', 'roles', owner, {
        name: 'Greedy',
        permissionKeys: ['identity.team-member.invite'],
      });
      expect([protectedKey.status, (protectedKey.body as { code: string }).code]).toEqual([
        403,
        'role.not-grantable',
      ]);
      const foreign = await call('put', code, 'seller', `roles/${OTHER_ROLE}`, owner, {
        name: 'X',
        permissionKeys: [],
        expectedVersion: 1,
      });
      expect([foreign.status, (foreign.body as { code: string }).code]).toEqual([
        404,
        'role.unknown',
      ]);
      const staleSeller = await call('delete', code, 'seller', `roles/${roleId}`, owner, {
        expectedVersion: 7,
      });
      expect([staleSeller.status, (staleSeller.body as { code: string }).code]).toEqual([
        409,
        'conflict.stale',
      ]);
      const unversioned = await call('put', code, 'seller', `roles/${roleId}`, owner, {
        name: 'X',
        permissionKeys: [],
      });
      expect([unversioned.status, (unversioned.body as { code: string }).code]).toEqual([
        400,
        'validation.failed',
      ]);
      expect(
        (await call('delete', code, 'seller', `roles/${roleId}`, owner, { expectedVersion: 1 }))
          .body,
      ).toEqual({
        code: 'role.deleted',
        roleId,
      });

      const manager = sessionOf(code, MANAGER, 'seller');
      const staff = await call('post', code, 'seller', 'roles', manager, {
        name: 'Nope',
        permissionKeys: [],
      });
      expect([staff.status, staff.body]).toEqual([403, { statusCode: 403, code: 'access.denied' }]);
      // The catalogue is open to staff with the view key, with every action denied.
      const view = await call('get', code, 'seller', 'roles', manager);
      expect(view.status).toBe(200);
      // An admin session on the seller routes is refused, and a query parameter too.
      expect(
        (await call('get', code, 'seller', 'roles', sessionOf(code, ROOT, 'admin'))).status,
      ).toBe(401);
      const query = await http()
        .get('/identity/seller/roles?sellerId=x')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...owner });
      expect(query.status).toBe(400);
    });
  });

  it.each(TEST_MARKETS)(
    'maps role.in-use and a lost race (conflict.stale) to 409 in %s',
    async (code) => {
      await boot({ limit: 5 });
      await seeded(code);
      const root = sessionOf(code, ROOT, 'admin');
      const created = await call('post', code, 'admin', 'roles', root, {
        name: 'Held',
        permissionKeys: [],
      });
      const roleId = (created.body as { roleId: string }).roleId;
      fakes.seedAssignment({
        id: id<'RoleAssignment'>('01990000-0000-7000-8000-00000000e999'),
        marketId: code as AccountState['marketId'],
        accountId: VIEWER,
        roleId: roleId as Id<'Role'>,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });

      const inUse = await call('delete', code, 'admin', `roles/${roleId}`, root, {
        expectedVersion: 1,
      });
      expect([inUse.status, inUse.body]).toEqual([409, { statusCode: 409, code: 'role.in-use' }]);

      // A write that loses the version race: the platform filter answers 409 conflict.stale.
      const lost = jest
        .spyOn(fakes.roleRepository, 'saveCustom')
        .mockRejectedValue(new StaleAggregateError('role', roleId));
      try {
        const stale = await call('put', code, 'admin', `roles/${roleId}`, root, {
          name: 'Held 2',
          permissionKeys: [],
          expectedVersion: 1,
        });
        expect(stale.status).toBe(409);
        expect((stale.body as { code: string }).code).toBe('conflict.stale');
      } finally {
        lost.mockRestore();
      }
    },
  );

  describe.each(TEST_MARKETS)('Update team access in market %s (seller panel 0.3; R15)', (code) => {
    const STEP_UP_ACTION = 'identity.team.change-role';
    const keysOfMember = async (account: Id<'Account'>) =>
      [
        ...(await fakes.grantReader.grantsOf(marketOf(code), [account])).get(account)!.storedKeys,
      ].sort();
    const confirm = (headers: Record<string, string>, body: unknown = { revision: 2 }) =>
      call('post', code, 'seller', 'team-access-update', headers, body);
    const view = (headers: Record<string, string>) =>
      call('get', code, 'seller', 'team-access-update', headers);

    it('shows the owner every added key per role; one confirmation gives them, a second writes nothing', async () => {
      await boot();
      await seeded(code);
      const owner = sessionOf(code, OWNER, 'seller');
      const manager = sessionOf(code, MANAGER, 'seller');
      const role = fakes.roles.get(roleOf(code, 'seller', 'store-manager'))!;
      const today = [...role.permissionKeys];
      expect(await keysOfMember(MANAGER)).toEqual(today);

      const pending = await view(owner);
      expect(pending.status).toBe(200);
      expect(pending.headers['cache-control']).toBe('no-store');
      const body = pending.body as {
        pending: { revision: number; roles: { seedCode: string; members: number }[] };
      };
      expect(body.pending.revision).toBe(2);
      expect(body.pending.roles.map((r) => [r.seedCode, r.members]).sort()).toEqual([
        ['bookkeeper', 0],
        ['catalogue-stock', 0],
        ['customer-service', 0],
        ['order-fulfilment', 0],
        ['store-manager', 1],
      ]);
      expect(body.pending.roles).toContainEqual({
        roleId: role.id,
        seedCode: 'store-manager',
        members: 1,
        addedKeys: role.additions!.map((a) => a.key),
      });
      // The Roles page shows what members hold now, not what waits.
      const catalogueKeys = async () =>
        (
          (await call('get', code, 'seller', 'roles', owner)).body as {
            items: { roleId: string; permissionKeys: string[] }[];
          }
        ).items.find((item) => item.roleId === role.id)!.permissionKeys;
      expect(await catalogueKeys()).toEqual(today);
      expect((await call('get', code, 'seller', 'roles', manager)).status).toBe(200);
      fakes.audits.length = 0;

      const confirmed = await confirm(owner);

      expect([confirmed.status, confirmed.body]).toEqual([200, { code: 'team-access.confirmed' }]);
      const full = [...today, ...role.additions!.map((a) => a.key)].sort();
      expect(await keysOfMember(MANAGER)).toEqual(full);
      expect(await catalogueKeys()).toEqual(full);
      expect(fakes.audits).toEqual([
        expect.objectContaining({
          action: 'identity.team-access.confirmed',
          targetId: SELLER_ID,
          marketId: code,
          before: { revision: 0 },
          after: { revision: 2 },
        }),
      ]);
      expect(fakes.teamAccessSteps).toEqual([
        {
          marketId: code,
          sellerId: SELLER_ID,
          revision: 2,
          confirmedBy: OWNER,
          reachedAt: START,
        },
      ]);

      const again = await confirm(owner);
      expect([again.status, again.body]).toEqual([200, { code: 'team-access.already-confirmed' }]);
      expect((await view(owner)).body).toEqual({ pending: null });
      expect(fakes.audits).toHaveLength(1);
      expect(fakes.teamAccessSteps).toHaveLength(1);
    });

    it('a custom role never changes', async () => {
      await boot({ limit: 5 });
      await seeded(code);
      const owner = sessionOf(code, OWNER, 'seller');
      const created = await call('post', code, 'seller', 'roles', owner, {
        name: 'Packers',
        permissionKeys: ['identity.team-member.view'],
      });
      const roleId = (created.body as { roleId: Id<'Role'> }).roleId;
      const before = fakes.roles.get(roleId);

      expect((await confirm(owner)).status).toBe(200);

      expect(fakes.roles.get(roleId)).toEqual(before);
      const [assignment] = [...fakes.assignments.values()].filter((a) => a.accountId === MANAGER);
      fakes.assignments.set(assignment!.id, { ...assignment!, roleId });
      expect(await keysOfMember(MANAGER)).toEqual(['identity.team-member.view']);
    });

    it('is the owner’s alone, with the CSRF token and a fresh code', async () => {
      const stepUps: string[] = [];
      let stepUp: Result<void, StepUpRefusal> = ok(undefined);
      await boot({
        stepUp: (_context, actionKey) => {
          stepUps.push(actionKey);
          return Promise.resolve(stepUp);
        },
      });
      await seeded(code);
      const owner = sessionOf(code, OWNER, 'seller');
      const manager = sessionOf(code, MANAGER, 'seller');
      const denied = { statusCode: 403, code: 'access.denied' };

      for (const answer of [await view(manager), await confirm(manager)]) {
        expect([answer.status, answer.body]).toEqual([403, denied]);
      }
      expect((await view({})).status).toBe(401);
      expect((await confirm({})).status).toBeGreaterThanOrEqual(401);
      const noCsrf = await confirm({ cookie: owner.cookie });
      expect([noCsrf.status, noCsrf.body]).toEqual([
        403,
        { statusCode: 403, code: 'request.csrf' },
      ]);
      stepUp = err({ code: 'second-factor.required', actionKey: STEP_UP_ACTION });
      const noCode = await confirm(owner);
      expect([noCode.status, (noCode.body as { code: string }).code]).toEqual([
        403,
        'second-factor.required',
      ]);
      expect(new Set(stepUps)).toEqual(new Set([STEP_UP_ACTION]));

      expect(fakes.teamAccessSteps).toEqual([]);
      expect(await keysOfMember(MANAGER)).not.toContain('ordering.seller-order.view');
    });

    it('refuses a list that is not the current one, and a malformed body', async () => {
      await boot();
      await seeded(code);
      const owner = sessionOf(code, OWNER, 'seller');

      // Newer than the seed, and the list of an older build that a newer revision has joined.
      for (const revision of [3, 1]) {
        const other = await confirm(owner, { revision });
        expect([revision, other.status, (other.body as { code: string }).code]).toEqual([
          revision,
          409,
          'team-access.changed',
        ]);
      }
      for (const body of [{}, { revision: 0 }, { revision: '1' }, { revision: 1, sellerId: 'x' }]) {
        const refused = await confirm(owner, body);
        expect([body, refused.status, (refused.body as { code: string }).code]).toEqual([
          body,
          400,
          'validation.failed',
        ]);
      }
      expect(fakes.teamAccessSteps).toEqual([]);
    });

    it('answers nothing for a store that is not approved', async () => {
      await boot();
      await seeded(code);
      const access = fakes.sellerAccess.get(SELLER_ID)!;
      fakes.sellerAccess.set(SELLER_ID, { ...access, state: 'pending' });
      const owner = sessionOf(code, OWNER, 'seller');

      for (const answer of [await view(owner), await confirm(owner)]) {
        expect(answer.status).toBe(403);
      }
      expect(fakes.teamAccessSteps).toEqual([]);
    });
  });

  it('fails closed while the Market configures no role limit (access.unavailable)', async () => {
    await boot({ limit: null });
    await seeded('AU');

    const refused = await call('post', 'AU', 'admin', 'roles', sessionOf('AU', ROOT, 'admin'), {
      name: 'N',
      permissionKeys: [],
    });

    expect([refused.status, (refused.body as { code: string }).code]).toEqual([
      503,
      'access.unavailable',
    ]);
  });

  it('fails closed for a seller role too while the Market configures no limit (Sajad, PR #228)', async () => {
    await boot({ limit: null });
    await seeded('AU');

    const refused = await call('post', 'AU', 'seller', 'roles', sessionOf('AU', OWNER, 'seller'), {
      name: 'N',
      permissionKeys: [],
    });

    expect([refused.status, (refused.body as { code: string }).code]).toEqual([
      503,
      'access.unavailable',
    ]);
  });

  it('refuses the seller role past the real AU limit with role.limit (Sajad, PR #228)', async () => {
    await boot();
    await seeded('AU');
    const owner = sessionOf('AU', OWNER, 'seller');
    const limit = app.get(MarketRegistry).get(marketOf('AU').marketId).identity.customRoleLimits!
      .seller;
    // The seeded seller already holds no custom role of its own: every one below is counted.
    for (let n = 0; n < limit; n += 1) {
      const created = await call('post', 'AU', 'seller', 'roles', owner, {
        name: `Role ${n}`,
        permissionKeys: [],
      });
      expect(created.status).toBe(201);
    }

    const refused = await call('post', 'AU', 'seller', 'roles', owner, {
      name: 'One more',
      permissionKeys: [],
    });

    expect([refused.status, (refused.body as { code: string }).code]).toEqual([409, 'role.limit']);
  });
});
