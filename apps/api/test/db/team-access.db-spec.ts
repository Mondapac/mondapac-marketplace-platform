import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  ROLE_GRANT_READER,
  type RoleGrantReader,
} from '../../src/modules/identity/application/ports/role-grant-reader';
import {
  ROLE_SEED,
  type RoleSeed,
  type SeededRole,
} from '../../src/modules/identity/application/ports/role-seed';
import { ConfirmTeamAccessUpdate } from '../../src/modules/identity/application/use-cases/confirm-team-access-update.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { ViewTeamAccessUpdate } from '../../src/modules/identity/application/use-cases/view-team-access-update.use-case';
import { CheckedInRoleSeed } from '../../src/modules/identity/infrastructure/seed/checked-in-role-seed';
import {
  AUTHORISATION_CHECK,
  type AccessDeclaration,
  type AuthorisationCheck,
} from '../../src/platform/authz';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf, otherMarketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// "Update team access" on PostgreSQL (seller panel upgrade 0.3; Hassan R15), for both Market
// fixtures, as the application role: a member of an existing store keeps today's keys until its
// owner confirms once, a later revision waits the same way, a custom role and other stores never
// change, and two confirmations at once write one step and one audit row. The default roles are
// shared rows, so each case brings a role of its own, under its own seed code, whose additions
// carry high revisions no other file uses.

const CREATED = '2026-12-24T00:00:00Z';
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const [BASE, FIRST, SECOND] = [
  'identity.team-member.view',
  'inventory.stock.view',
  'inventory.stock.edit',
] as const;
const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;

describe.each(TEST_MARKETS)('Update team access in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const checkedIn = new CheckedInRoleSeed().roles();
  /** This file's role, as the build under test ships it. */
  let own: SeededRole | null = null;
  /** Roles of the build whose seed transaction has not run or failed. */
  let notSeeded: readonly SeededRole[] = [];
  const seed: RoleSeed = {
    roles: () => [...checkedIn, ...(own === null ? [] : [own]), ...notSeeded],
  };
  let app: NestExpressApplication;
  let sql: Client;
  let logs: jest.SpyInstance[];

  beforeAll(async () => {
    ({ app } = await createTestApp({
      env: { DATABASE_URL: testDatabaseUrl() },
      override: (builder) => builder.overrideProvider(ROLE_SEED).useValue(seed),
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    // Other files list a store's roles: leave none of this file's behind.
    await sql.query(
      `DELETE FROM identity.role_assignments a USING identity.roles r
        WHERE r.market_id = a.market_id AND r.id = a.role_id AND r.market_id = $1
          AND r.seed_code LIKE 'db-access-%'`,
      [code],
    );
    await sql.query(
      `DELETE FROM identity.roles WHERE market_id = $1 AND seed_code LIKE 'db-access-%'`,
      [code],
    );
    await sql.end();
    await app.close();
  });
  beforeEach(() => {
    notSeeded = [];
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const ship = async (seedVersion: number, additions: SeededRole['additions']) => {
    own = {
      scope: 'seller',
      kind: 'default',
      seedCode: own?.seedCode ?? `db-access-${randomBytes(4).toString('hex')}`,
      seedVersion,
      nameKey: 'identity.role.store-manager',
      permissionKeys: [BASE],
      ...(additions === undefined ? {} : { additions }),
    };
    const seeded = await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-team-access-${randomUUID()}`), {});
    expect(seeded).toMatchObject({ ok: true });
  };
  const roleId = async (seedCode: string): Promise<string> => {
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = 'seller' AND seed_code = $2`,
      [code, seedCode],
    );
    return rows[0]!.id;
  };

  async function store(): Promise<Id<'Seller'>> {
    const id = newId<'Seller'>();
    await sql.query(
      `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
       state_changed_at, reapply_count, registered_at, version, created_at)
       VALUES ($1, $2, 'default', 'self', 'approved', $3, 0, $3, 1, $3)`,
      [id, code, CREATED],
    );
    return id;
  }

  async function member(sellerId: Id<'Seller'>, role: string): Promise<Id<'Account'>> {
    const id = newId<'Account'>();
    const email = `Member.${id}@Shop.example`;
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', 'seller', $3, $4, 'Member', 'active', $5, $5, 1, $5)`,
      [id, code, email, email.toLowerCase(), CREATED],
    );
    await sql.query(
      `INSERT INTO identity.password_credentials
         (market_id, tenant_id, account_id, password_hash, changed_at)
       VALUES ($1, 'default', $2, $3, $4)`,
      [code, id, PASSWORD_HASH, CREATED],
    );
    await sql.query(
      `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
       state, removed_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, 'active', NULL, 1, $5)`,
      [newId(), code, id, sellerId, CREATED],
    );
    await sql.query(
      `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
       assigned_by_account_id, assigned_at, version)
       VALUES ($1, $2, 'default', $3, $4, NULL, $5, 1)`,
      [newId(), code, id, role, CREATED],
    );
    return id;
  }

  const as = (accountId: Id<'Account'>, sellerId: Id<'Seller'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId,
        sessionId: newId<'Session'>(),
        sellerId,
      }),
      `db-team-access-${randomUUID()}`,
    );

  /** The stored keys the one grant read answers for the account, in the given Market. */
  async function keysOf(accountId: Id<'Account'>, on = market): Promise<readonly string[]> {
    const read = await app
      .get<UnitOfWork>(UNIT_OF_WORK)
      .run(
        on,
        async () => ok(await app.get<RoleGrantReader>(ROLE_GRANT_READER).grantsOf(on, [accountId])),
        { readOnly: true },
      );
    if (!read.ok) throw new Error('the grant read failed');
    return read.value.get(accountId)?.storedKeys ?? [];
  }
  const allowed = async (accountId: Id<'Account'>, sellerId: Id<'Seller'>, key: string) => {
    const declaration: AccessDeclaration = {
      name: 'identity.db-fixture',
      rule: { kind: 'permissions', allOf: [key as never] },
    };
    const check = app.get<AuthorisationCheck>(AUTHORISATION_CHECK);
    return (await check.check(as(accountId, sellerId), declaration)).allowed;
  };
  const stepsOf = async (sellerId: Id<'Seller'>) =>
    (
      await sql.query<{ revision: number; confirmed_by_account_id: string | null }>(
        `SELECT revision, confirmed_by_account_id FROM identity.seller_team_access
          WHERE market_id = $1 AND seller_id = $2 ORDER BY revision`,
        [code, sellerId],
      )
    ).rows;
  const auditOf = async (sellerId: Id<'Seller'>) =>
    (
      await sql.query(
        `SELECT actor_type, before, after FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 AND action = 'identity.team-access.confirmed'
          ORDER BY occurred_at`,
        [code, sellerId],
      )
    ).rows as unknown[];

  // First in the file: the roles of the other cases carry later revisions.
  it('offers the opening hours keys to a store that confirmed revision 1, and only those (ADR-0064)', async () => {
    own = null;
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-team-access-${randomUUID()}`), {});
    const [HOURS_VIEW, HOURS_MANAGE, STATUS] = [
      'sellers.store-hours.view',
      'sellers.store-hours.manage',
      'sellers.store-status.manage',
    ] as const;
    const sellerId = await store();
    await sql.query(
      `INSERT INTO identity.seller_team_access
         (market_id, tenant_id, seller_id, revision, confirmed_by_account_id, reached_at)
       VALUES ($1, 'default', $2, 1, NULL, $3)`,
      [code, sellerId, CREATED],
    );
    const owner = await member(sellerId, await roleId('seller-owner'));
    const manager = await member(sellerId, await roleId('store-manager'));
    const packer = await member(sellerId, await roleId('order-fulfilment'));
    const hoursKeysOf = async (id: Id<'Account'>) =>
      (await keysOf(id)).filter((key) => /^sellers\.store-(hours|status)\./.test(key)).sort();
    expect([await hoursKeysOf(manager), await hoursKeysOf(packer)]).toEqual([[], []]);
    expect(await allowed(packer, sellerId, STATUS)).toBe(false);

    const view = await app.get(ViewTeamAccessUpdate).execute(as(owner, sellerId), {});
    if (!view.ok || view.value.pending === null) throw new Error('nothing is pending');
    expect(view.value.pending.revision).toBe(2);
    const waiting = view.value.pending.roles.map(
      (role) => [role.seedCode, [...role.addedKeys].sort()] as const,
    );
    expect(Object.fromEntries(waiting)).toEqual({
      'store-manager': [HOURS_MANAGE, HOURS_VIEW, STATUS],
      'order-fulfilment': [HOURS_VIEW, STATUS],
    });

    await expect(
      app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 2 }),
    ).resolves.toEqual({ ok: true, value: { code: 'team-access.confirmed' } });
    expect((await stepsOf(sellerId)).map((step) => step.revision)).toEqual([1, 2]);
    expect([await hoursKeysOf(manager), await hoursKeysOf(packer)]).toEqual([
      [HOURS_MANAGE, HOURS_VIEW, STATUS],
      [HOURS_VIEW, STATUS],
    ]);
    expect(await allowed(packer, sellerId, STATUS)).toBe(true);
    expect(await allowed(packer, sellerId, HOURS_MANAGE)).toBe(false);
  });

  it('keeps every member as it is until the owner confirms, once per revision', async () => {
    own = null;
    await ship(1, undefined);
    const role = await roleId(own!.seedCode);
    const sellerId = await store();
    const otherStore = await store();
    const owner = await member(sellerId, await roleId('seller-owner'));
    const staff = await member(sellerId, role);
    const elsewhere = await member(otherStore, role);
    const customId = newId<'Role'>();
    await sql.query(
      `INSERT INTO identity.roles (id, market_id, tenant_id, scope, kind, name, name_normalized,
         seller_id, version, created_at)
       VALUES ($1, $2, 'default', 'seller', 'custom', $3, $3, $4, 1, now())`,
      [customId, code, `custom-${randomBytes(4).toString('hex')}`, sellerId],
    );
    await sql.query(
      `INSERT INTO identity.role_permissions (market_id, tenant_id, role_id, permission_key)
       VALUES ($1, 'default', $2, $3)`,
      [code, customId, BASE],
    );
    const custom = await member(sellerId, customId);

    // The next build offers a key. Nobody holds it.
    await ship(2, [{ key: FIRST, revision: 9001 }]);
    expect([await keysOf(staff), await keysOf(elsewhere), await keysOf(custom)]).toEqual([
      [BASE],
      [BASE],
      [BASE],
    ]);
    expect(await allowed(staff, sellerId, FIRST)).toBe(false);

    const view = await app.get(ViewTeamAccessUpdate).execute(as(owner, sellerId), {});
    if (!view.ok || view.value.pending === null) throw new Error('nothing is pending');
    expect(view.value.pending.revision).toBe(9001);
    expect(view.value.pending.roles).toContainEqual({
      roleId: role,
      seedCode: own!.seedCode,
      members: 1,
      addedKeys: [FIRST],
    });

    await expect(
      app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 9001 }),
    ).resolves.toEqual({ ok: true, value: { code: 'team-access.confirmed' } });

    // Only this store, only the default role.
    expect(await keysOf(staff)).toEqual([BASE, FIRST].sort());
    expect(await allowed(staff, sellerId, FIRST)).toBe(true);
    expect([await keysOf(elsewhere), await keysOf(custom)]).toEqual([[BASE], [BASE]]);
    expect(await keysOf(staff, marketOf(otherMarketOf(code)))).toEqual([]);
    expect(await stepsOf(sellerId)).toEqual([{ revision: 9001, confirmed_by_account_id: owner }]);
    expect(await auditOf(sellerId)).toEqual([
      {
        actor_type: expect.any(String) as string,
        before: { revision: 0 },
        after: { revision: 9001 },
      },
    ]);

    // A later build adds a key: it waits for its own confirmation.
    await ship(3, [
      { key: FIRST, revision: 9001 },
      { key: SECOND, revision: 9002 },
    ]);
    expect(await keysOf(staff)).toEqual([BASE, FIRST].sort());
    await expect(
      app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 9001 }),
    ).resolves.toEqual({ ok: true, value: { code: 'team-access.already-confirmed' } });
    expect(await keysOf(staff)).toEqual([BASE, FIRST].sort());
    await app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 9002 });
    expect(await keysOf(staff)).toEqual([BASE, FIRST, SECOND].sort());
    expect((await stepsOf(sellerId)).map((step) => step.revision)).toEqual([9001, 9002]);

    // A removed member holds nothing extra, even before its assignment goes.
    await sql.query(
      `UPDATE identity.seller_memberships SET state = 'removed', removed_at = now()
        WHERE market_id = $1 AND account_id = $2`,
      [code, staff],
    );
    expect(await keysOf(staff)).toEqual([BASE]);
  });

  it('writes one step and one audit row for two confirmations at once', async () => {
    own = null;
    await ship(1, [{ key: FIRST, revision: 9101 }]);
    const sellerId = await store();
    const owner = await member(sellerId, await roleId('seller-owner'));
    const confirm = () =>
      app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 9101 });

    const answers = await Promise.all([confirm(), confirm()]);

    expect(answers.map((a) => (a.ok ? a.value.code : a.error.code)).sort()).toEqual([
      'team-access.already-confirmed',
      'team-access.confirmed',
    ]);
    expect(await stepsOf(sellerId)).toHaveLength(1);
    expect(await auditOf(sellerId)).toHaveLength(1);
  });

  it('offers and accepts nothing while a default role is not seeded at the version of the build', async () => {
    own = null;
    await ship(1, [{ key: FIRST, revision: 9201 }]);
    const sellerId = await store();
    const owner = await member(sellerId, await roleId('seller-owner'));
    const view = async () => {
      const read = await app.get(ViewTeamAccessUpdate).execute(as(owner, sellerId), {});
      return read.ok && read.value.pending?.revision;
    };
    const confirm = () =>
      app.get(ConfirmTeamAccessUpdate).execute(as(owner, sellerId), { revision: 9201 });
    expect(await view()).toBe(9201);

    // The build ships another role with a key of the same revision; its seed has not run yet.
    const late = { ...own!, seedCode: `db-access-${randomBytes(4).toString('hex')}` };
    const shipped = own!;
    notSeeded = [late];
    expect(await view()).toBeUndefined();
    expect(await confirm()).toEqual({ ok: false, error: { code: 'team-access.changed' } });
    // The same for a role that is stored, at an older version.
    notSeeded = [];
    own = { ...shipped, seedVersion: 2 };
    expect(await view()).toBeUndefined();
    expect(await confirm()).toEqual({ ok: false, error: { code: 'team-access.changed' } });
    expect(await stepsOf(sellerId)).toEqual([]);

    own = shipped;
    expect(await view()).toBe(9201);
    expect(await confirm()).toMatchObject({ value: { code: 'team-access.confirmed' } });
  });

  it('refuses malformed rows and any edit of a step as the application role', async () => {
    const sellerId = await store();
    const step = (revision: number, seller: string = sellerId) =>
      sql.query(
        `INSERT INTO identity.seller_team_access
           (market_id, tenant_id, seller_id, revision, confirmed_by_account_id, reached_at)
         VALUES ($1, 'default', $2, $3, NULL, $4)`,
        [code, seller, revision, CREATED],
      );
    await expect(step(0)).rejects.toMatchObject({ code: '23514' });
    await expect(step(1, newId())).rejects.toMatchObject({ code: '23503' });
    await step(1);
    await expect(step(1)).rejects.toMatchObject({ code: '23505' });
    await expect(
      sql.query(`UPDATE identity.seller_team_access SET revision = 2 WHERE seller_id = $1`, [
        sellerId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql.query(`DELETE FROM identity.seller_team_access WHERE seller_id = $1`, [sellerId]),
    ).rejects.toMatchObject({ code: '42501' });
    const addition = (key: string, revision: number) =>
      sql.query(
        `INSERT INTO identity.role_access_additions
           (market_id, tenant_id, role_id, permission_key, revision)
         SELECT market_id, 'default', id, $2::text, $3::int FROM identity.roles
          WHERE market_id = $1 AND scope = 'seller' AND seed_code = 'seller-owner'`,
        [code, key, revision],
      );
    await expect(addition('not a key', 1)).rejects.toMatchObject({ code: '23514' });
    await expect(addition(FIRST, 0)).rejects.toMatchObject({ code: '23514' });
  });
});
