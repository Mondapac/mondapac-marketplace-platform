import { randomBytes, randomUUID } from 'node:crypto';
import { devNull } from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../src/modules/catalog/contracts/permissions';
import {
  ROLE_GRANT_READER,
  type RoleGrantReader,
} from '../../src/modules/identity/application/ports/role-grant-reader';
import {
  ROLE_SEED,
  type RoleSeed,
  type SeededRole,
} from '../../src/modules/identity/application/ports/role-seed';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import {
  SELLER_ACCESS_APPROVE,
  SELLER_ACCESS_VIEW,
  SELLER_ROLE_VIEW,
  TEAM_MEMBER_VIEW,
} from '../../src/modules/identity/contracts/permissions';
import { IdentityModule } from '../../src/modules/identity/identity.module';
import { SEED_ROLES_JOB } from '../../src/modules/identity/presentation/jobs/seed-roles.job';
import { CheckedInRoleSeed } from '../../src/modules/identity/infrastructure/seed/checked-in-role-seed';
import {
  AUDIT_WRITER,
  AuditWriteRefusedError,
  type AuditWriter,
} from '../../src/platform/audit/audit-writer';
import {
  AUTHORISATION_CHECK,
  PermissionRegistry,
  type AccessDeclaration,
  type AuthorisationCheck,
} from '../../src/platform/authz';
import { Scheduler } from '../../src/platform/scheduler/scheduler';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { testAppConfig, TEST_MARKETS } from '../support/test-config';
import { marketOf, otherMarketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The role seed and the permission path of slice 8a-1 on PostgreSQL (identity design 5.5, 5.6,
// 6.7; platform-audit 14), for both Market fixtures, as the application role: the default
// roles of 5.6 with their key rows, the audited seed-version upgrade through the real audit
// writer (whose permission-key check is the registry since this slice, so a row naming keys is
// accepted), and the grant read with the real AuthorisationCheck for admin fixture accounts.
// Admin accounts and their assignments are inserted by SQL here: no seed, route or script
// creates an admin (platform-audit 14 condition 1). Roles are shared rows of a Market, so this
// file asserts on its own seed codes and on the checked-in roles, never on counts of the table.

const CREATED = '2026-10-08T00:00:00Z';
/** A fresh id in the shape the shared kernel parses (version 7). */
const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;

describe.each(TEST_MARKETS)(
  'the role seed and the permission path in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const checkedIn = new CheckedInRoleSeed().roles();
    /** Roles a test adds to the checked-in seed, under seed codes of its own. */
    let extra: SeededRole[] = [];
    /** A seed version for the checked-in seller-owner, as a later build would ship it. */
    let ownerSeedVersion: number | null = null;
    const seed: RoleSeed = {
      roles: () => [
        ...checkedIn.map((role) =>
          role.seedCode === 'seller-owner' && ownerSeedVersion !== null
            ? { ...role, seedVersion: ownerSeedVersion }
            : role,
        ),
        ...extra,
      ],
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
      await sql.end();
      await app.close();
    });
    beforeEach(() => {
      extra = [];
      logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
      );
    });
    afterEach(() => logs.forEach((spy) => spy.mockRestore()));

    const system = () => testCallContext(market, 'system', `db-role-seed-${randomUUID()}`);
    const seedRoles = () => app.get(SeedRoles).execute(system(), {});

    async function roleRow(scope: string, seedCode: string) {
      const { rows } = await sql.query<{
        id: string;
        kind: string;
        seed_version: number;
        version: number;
        seller_id: string | null;
      }>(
        `SELECT id, kind, seed_version, version, seller_id FROM identity.roles
        WHERE market_id = $1 AND scope = $2 AND seed_code = $3`,
        [code, scope, seedCode],
      );
      expect(rows).toHaveLength(1);
      return rows[0]!;
    }

    async function keysOf(roleId: string): Promise<string[]> {
      const { rows } = await sql.query<{ permission_key: string }>(
        `SELECT permission_key FROM identity.role_permissions
        WHERE market_id = $1 AND role_id = $2 ORDER BY permission_key`,
        [code, roleId],
      );
      return rows.map((r) => r.permission_key);
    }

    it('creates the roles of 5.6 as shared rows with their keys; a second run changes nothing', async () => {
      await expect(seedRoles()).resolves.toMatchObject({ ok: true });

      for (const role of checkedIn) {
        const row = await roleRow(role.scope, role.seedCode);
        expect([role.seedCode, row.kind, row.seller_id, row.seed_version]).toEqual([
          role.seedCode,
          role.kind,
          null,
          role.seedVersion,
        ]);
        // A system role stores no key: it holds every key of its scope (5.5).
        expect([role.seedCode, await keysOf(row.id)]).toEqual([
          role.seedCode,
          role.kind === 'system' ? [] : [...role.permissionKeys].sort(),
        ]);
      }
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 0 } });
    });

    /** A default seller-scope role under a seed code of this test's own. */
    const ownRole = (
      seedCode: string,
      seedVersion: number,
      permissionKeys: string[],
    ): SeededRole => ({
      scope: 'seller',
      kind: 'default',
      seedCode,
      seedVersion,
      nameKey: 'identity.role.store-manager',
      permissionKeys,
    });
    const newSeedCode = (prefix: string) => `${prefix}-${randomBytes(4).toString('hex')}`;

    async function auditRowsOf(roleId: string) {
      const { rows } = await sql.query<{ action: string; before: unknown; after: unknown }>(
        `SELECT action, before, after FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 ORDER BY occurred_at, action`,
        [code, roleId],
      );
      return rows;
    }

    /** Identity's audit writer refuses every row while `work` runs. */
    async function whileAuditRefuses<T>(work: () => Promise<T>): Promise<T> {
      const writer = app.select(IdentityModule).get<AuditWriter>(AUDIT_WRITER, { strict: true });
      const refusing = jest
        .spyOn(writer, 'record')
        .mockRejectedValue(new AuditWriteRefusedError('entry-invalid', 'after'));
      try {
        return await work();
      } finally {
        refusing.mockRestore();
      }
    }

    it('a refused audit row rolls back the creation and the upgrade: role and key rows unchanged (PA W5; Sajad G2)', async () => {
      await seedRoles();
      const seedCode = newSeedCode('db-refused');

      // The creation: no role row, no key row.
      extra = [ownRole(seedCode, 1, [TEAM_MEMBER_VIEW.key])];
      await expect(whileAuditRefuses(seedRoles)).resolves.toEqual({
        ok: false,
        error: { code: 'seed.incomplete', failed: 1 },
      });
      const { rows: none } = await sql.query(
        `SELECT 1 FROM identity.roles WHERE market_id = $1 AND seed_code = $2`,
        [code, seedCode],
      );
      expect(none).toEqual([]);

      // Created for real, then an upgrade that is refused: version, seed version and keys stay.
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 1, upgraded: 0 } });
      const before = await roleRow('seller', seedCode);
      extra = [ownRole(seedCode, 2, [SELLER_ROLE_VIEW.key])];
      await expect(whileAuditRefuses(seedRoles)).resolves.toEqual({
        ok: false,
        error: { code: 'seed.incomplete', failed: 1 },
      });
      expect(await roleRow('seller', seedCode)).toEqual(before);
      expect(await keysOf(before.id)).toEqual([TEAM_MEMBER_VIEW.key]);
      expect((await auditRowsOf(before.id)).map((r) => r.action)).toEqual(['identity.role.seeded']);
    });

    it('two concurrent upgrades of one role: one applies, one seed-applied row (Sajad G5)', async () => {
      const seedCode = newSeedCode('db-race');
      extra = [ownRole(seedCode, 1, [TEAM_MEMBER_VIEW.key])];
      await seedRoles();
      const role = await roleRow('seller', seedCode);
      extra = [ownRole(seedCode, 2, [SELLER_ROLE_VIEW.key])];

      const results = await Promise.all([seedRoles(), seedRoles()]);

      expect(results.every((r) => r.ok)).toBe(true);
      expect(results.map((r) => (r.ok ? r.value.upgraded : -1)).reduce((a, b) => a + b, 0)).toBe(1);
      expect(await roleRow('seller', seedCode)).toMatchObject({ seed_version: 2, version: 2 });
      expect(await keysOf(role.id)).toEqual([SELLER_ROLE_VIEW.key]);
      expect(
        (await auditRowsOf(role.id)).filter((r) => r.action === 'identity.role.seed-applied'),
      ).toHaveLength(1);
    });

    it('never changes a stored role whose kind differs from the seed (Sajad G5)', async () => {
      const seedCode = newSeedCode('db-kind');
      extra = [ownRole(seedCode, 1, [TEAM_MEMBER_VIEW.key])];
      await seedRoles();
      const before = await roleRow('seller', seedCode);

      // A later build ships the same code as a system role at a newer version.
      extra = [{ ...ownRole(seedCode, 2, []), kind: 'system' }];
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 0 } });

      expect(await roleRow('seller', seedCode)).toEqual(before);
      expect(await keysOf(before.id)).toEqual([TEAM_MEMBER_VIEW.key]);
      expect((await auditRowsOf(before.id)).map((r) => r.action)).toEqual(['identity.role.seeded']);
      expect(
        logs
          .flatMap((spy) => spy.mock.calls as unknown[][])
          .some(
            (call) => (call[0] as { msg?: string }).msg === 'identity.seed-roles.kind-mismatch',
          ),
      ).toBe(true);
    });

    it('a Market seeded at onboarding-compliance version 1 gets sellers.seller-file.review on the next run; custom roles are untouched', async () => {
      const CERT_VIEW = 'certification.seller-certificate.view';
      const CERT_REVIEW = 'certification.seller-certificate.review';
      const ISSUER_VIEW = 'certification.issuer.view';
      const TYPE_VIEW = 'certification.type.view';
      const REVIEW = 'sellers.seller-file.review';
      const SELLER_VIEW = 'sellers.seller.view';
      const DETAILS = 'sellers.business-details.view';
      const RECALCULATE = 'sellers.seller-health.recalculate';
      const SETTINGS = 'sellers.seller-settings.edit';
      const ACCEPTANCE = 'legal.seller-acceptance.view';
      await seedRoles();
      const compliance = await roleRow('platform', 'onboarding-compliance');
      const viewer = await roleRow('platform', 'viewer');
      expect(compliance.seed_version).toBeGreaterThanOrEqual(4);
      expect(await keysOf(compliance.id)).toContain(REVIEW);

      // Put the Market back as the previous build left it: version 1, without the key.
      await sql.query(
        `UPDATE identity.roles SET seed_version = 1 WHERE market_id = $1 AND id = $2`,
        [code, compliance.id],
      );
      await sql.query(
        `DELETE FROM identity.role_permissions WHERE market_id = $1 AND role_id = $2 AND permission_key = ANY($3)`,
        [
          code,
          compliance.id,
          [
            REVIEW,
            SELLER_VIEW,
            DETAILS,
            CERT_VIEW,
            CERT_REVIEW,
            ISSUER_VIEW,
            TYPE_VIEW,
            RECALCULATE,
            SETTINGS,
            ACCEPTANCE,
          ],
        ],
      );
      // A custom platform role (kind custom, no seed code) that holds the same key and another.
      const customId = newId<'Role'>();
      await sql.query(
        `INSERT INTO identity.roles (id, market_id, tenant_id, scope, kind, name, name_normalized, version, created_at)
         VALUES ($1, $2, 'default', 'platform', 'custom', $3, $3, 1, now())`,
        [customId, code, `custom-${randomBytes(4).toString('hex')}`],
      );
      await sql.query(
        `INSERT INTO identity.role_permissions (market_id, tenant_id, role_id, permission_key)
         VALUES ($1, 'default', $2, $3), ($1, 'default', $2, $4)`,
        [code, customId, SELLER_ACCESS_VIEW.key, 'identity.platform-role.view'],
      );
      const customBefore = await sql.query(`SELECT * FROM identity.roles WHERE id = $1`, [
        customId,
      ]);
      const expectedKeys = [
        ...checkedIn.find((r) => r.seedCode === 'onboarding-compliance')!.permissionKeys,
      ].sort();
      const viewerKeys = await keysOf(viewer.id);

      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 1 } });

      const upgraded = await roleRow('platform', 'onboarding-compliance');
      expect([upgraded.id, upgraded.seed_version]).toEqual([compliance.id, 10]);
      expect(await keysOf(compliance.id)).toEqual(expectedKeys);
      expect(await keysOf(compliance.id)).toContain(REVIEW);
      const applied = (await auditRowsOf(compliance.id)).filter(
        (r) => r.action === 'identity.role.seed-applied',
      );
      expect(applied.at(-1)).toMatchObject({
        before: { seedVersion: 1 },
        after: {
          seedVersion: 10,
          addedKeys: [
            RECALCULATE,
            REVIEW,
            SELLER_VIEW,
            SETTINGS,
            DETAILS,
            CERT_VIEW,
            CERT_REVIEW,
            ISSUER_VIEW,
            TYPE_VIEW,
            ACCEPTANCE,
          ].sort(),
          removedKeys: [],
        },
      });
      // Custom roles and the other defaults are untouched.
      expect(
        (await sql.query(`SELECT * FROM identity.roles WHERE id = $1`, [customId])).rows,
      ).toEqual(customBefore.rows);
      expect(await keysOf(customId)).toEqual(
        ['identity.platform-role.view', SELLER_ACCESS_VIEW.key].sort(),
      );
      expect(await keysOf(viewer.id)).toEqual(viewerKeys);
      // Applied once.
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 0 } });
    });

    it('upgrades a newer seed version: the key rows change and one audited seed-applied row names them', async () => {
      const seedCode = `db-upgrade-${randomBytes(4).toString('hex')}`;
      const role = (seedVersion: number, permissionKeys: string[]): SeededRole => ({
        scope: 'seller',
        kind: 'default',
        seedCode,
        seedVersion,
        nameKey: 'identity.role.store-manager',
        permissionKeys,
      });
      extra = [role(1, [TEAM_MEMBER_VIEW.key])];
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 1, upgraded: 0 } });
      const created = await roleRow('seller', seedCode);
      expect(await keysOf(created.id)).toEqual([TEAM_MEMBER_VIEW.key]);

      extra = [role(2, [SELLER_ROLE_VIEW.key])];
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 1 } });

      const upgraded = await roleRow('seller', seedCode);
      expect([upgraded.id, upgraded.seed_version, upgraded.version]).toEqual([created.id, 2, 2]);
      expect(await keysOf(created.id)).toEqual([SELLER_ROLE_VIEW.key]);
      const { rows: audit } = await sql.query<{
        action: string;
        actor_type: string;
        target_type: string;
        before: unknown;
        after: unknown;
      }>(
        `SELECT action, actor_type, target_type, before, after FROM platform.audit_log
        WHERE market_id = $1 AND target_id = $2 ORDER BY occurred_at, action`,
        [code, created.id],
      );
      expect(audit.map((row) => row.action).sort()).toEqual([
        'identity.role.seed-applied',
        'identity.role.seeded',
      ]);
      expect(audit.find((row) => row.action === 'identity.role.seed-applied')).toMatchObject({
        actor_type: 'SYSTEM',
        target_type: 'identity.role',
        before: { seedVersion: 1 },
        after: {
          seedVersion: 2,
          addedKeys: [SELLER_ROLE_VIEW.key],
          removedKeys: [TEAM_MEMBER_VIEW.key],
        },
      });

      // The same version again, and an older one, change nothing.
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 0 } });
      extra = [role(1, [TEAM_MEMBER_VIEW.key])];
      await expect(seedRoles()).resolves.toEqual({ ok: true, value: { created: 0, upgraded: 0 } });
      expect(await keysOf(created.id)).toEqual([SELLER_ROLE_VIEW.key]);
    });

    describe('admin fixture accounts (tests only) and a Seller Owner', () => {
      /** Every stored account has one password credential (data design 5). */
      const insertCredential = (accountId: string) =>
        sql.query(
          `INSERT INTO identity.password_credentials
             (market_id, tenant_id, account_id, password_hash, changed_at)
           VALUES ($1, 'default', $2, $3, $4)`,
          [code, accountId, '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn', CREATED],
        );

      async function adminWith(seedCode: string | null): Promise<Id<'Account'>> {
        const id = newId<'Account'>();
        const email = `Admin.${id}@Admin.example`;
        await sql.query(
          `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, email_verified_at, signed_up_at, version,
           created_at)
         VALUES ($1, $2, 'default', 'admin', $3, $4, 'Admin', 'active', $5, $5, 1, $5)`,
          [id, code, email, email.toLowerCase(), CREATED],
        );
        await insertCredential(id);
        if (seedCode !== null) {
          const role = await roleRow('platform', seedCode);
          await sql.query(
            `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
             assigned_by_account_id, assigned_at, version)
           VALUES ($1, $2, 'default', $3, $4, NULL, $5, 1)`,
            [newId(), code, id, role.id, CREATED],
          );
        }
        return id;
      }

      /** An owner of an approved seller with the Seller Owner role, inserted as fixture rows. */
      async function sellerOwner(): Promise<{ accountId: Id<'Account'>; sellerId: Id<'Seller'> }> {
        const accountId = newId<'Account'>();
        const sellerId = newId<'Seller'>();
        const email = `Owner.${accountId}@Seller.example`;
        await sql.query(
          `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
             email_normalized, display_name, status, email_verified_at, signed_up_at, version,
             created_at)
           VALUES ($1, $2, 'default', 'seller', $3, $4, 'Owner', 'active', $5, $5, 1, $5)`,
          [accountId, code, email, email.toLowerCase(), CREATED],
        );
        await insertCredential(accountId);
        await sql.query(
          `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
             state_changed_at, reapply_count, registered_at, version, created_at)
           VALUES ($1, $2, 'default', 'self', 'approved', $3, 0, $3, 1, $3)`,
          [sellerId, code, CREATED],
        );
        await sql.query(
          `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id,
             seller_id, state, removed_at, version, created_at)
           VALUES ($1, $2, 'default', $3, $4, 'active', NULL, 1, $5)`,
          [newId(), code, accountId, sellerId, CREATED],
        );
        const role = await roleRow('seller', 'seller-owner');
        await sql.query(
          `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
             assigned_by_account_id, assigned_at, version)
           VALUES ($1, $2, 'default', $3, $4, NULL, $5, 1)`,
          [newId(), code, accountId, role.id, CREATED],
        );
        return { accountId, sellerId };
      }

      const needs = (key: string): AccessDeclaration => ({
        name: 'identity.db-fixture',
        rule: { kind: 'permissions', allOf: [key as never] },
      });
      const as = (accountId: Id<'Account'>) =>
        testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'admin',
            accountId,
            sessionId: newId<'Session'>(),
            sellerId: null,
          }),
        );

      it('reads the grants and decides the keys through the real AuthorisationCheck', async () => {
        await seedRoles();
        const administrator = await adminWith('platform-administrator');
        const compliance = await adminWith('onboarding-compliance');
        const moderator = await adminWith('catalogue-moderator');
        const noRole = await adminWith(null);

        const read = await app
          .get<UnitOfWork>(UNIT_OF_WORK)
          .run(
            market,
            async () =>
              ok(
                await app
                  .get<RoleGrantReader>(ROLE_GRANT_READER)
                  .grantsOf(market, [administrator, compliance, noRole]),
              ),
            { readOnly: true },
          );
        if (!read.ok) throw new Error('the grant read failed');
        const grants = read.value;
        expect(grants.get(administrator)).toMatchObject({
          kind: 'system',
          scope: 'platform',
          storedKeys: [],
        });
        expect(grants.get(compliance)).toMatchObject({ kind: 'default', scope: 'platform' });
        expect([...grants.get(compliance)!.storedKeys].sort()).toEqual(
          [...checkedIn.find((r) => r.seedCode === 'onboarding-compliance')!.permissionKeys].sort(),
        );
        expect(grants.has(noRole)).toBe(false);

        const check = app.get<AuthorisationCheck>(AUTHORISATION_CHECK);
        const allowed = async (accountId: Id<'Account'>, key: string) =>
          (await check.check(as(accountId), needs(key))).allowed;
        expect(await allowed(administrator, SELLER_ACCESS_APPROVE.key)).toBe(true);
        expect(await allowed(compliance, SELLER_ACCESS_APPROVE.key)).toBe(true);
        expect(await allowed(moderator, SELLER_ACCESS_APPROVE.key)).toBe(false);
        expect(await allowed(moderator, SELLER_ACCESS_VIEW.key)).toBe(true);
        expect(await allowed(noRole, SELLER_ACCESS_VIEW.key)).toBe(false);
        // A platform role never reaches a seller key, not even the Platform Administrator's.
        expect(await allowed(administrator, TEAM_MEMBER_VIEW.key)).toBe(false);
      });

      it('admits the Seller Owner under every seller key and no platform key (R3)', async () => {
        await seedRoles();
        const { accountId, sellerId } = await sellerOwner();
        const context = testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'seller',
            accountId,
            sessionId: newId<'Session'>(),
            sellerId,
          }),
        );
        const check = app.get<AuthorisationCheck>(AUTHORISATION_CHECK);

        // Every seller key the sealed registry declares, sellers.business-identity.edit included.
        const sellerKeys = [...app.get(PermissionRegistry).keysOf('seller')];
        expect(sellerKeys).toContain('sellers.business-identity.edit');
        for (const key of sellerKeys) {
          expect([key, await check.check(context, needs(key))]).toEqual([key, { allowed: true }]);
        }
        await expect(check.check(context, needs(SELLER_ACCESS_VIEW.key))).resolves.toMatchObject({
          allowed: false,
        });
      });

      it("a Platform Administrator of this Market holds nothing under the other Market's context (canary)", async () => {
        await seedRoles();
        const administrator = await adminWith('platform-administrator');
        const elsewhere = marketOf(otherMarketOf(code));

        const read = await app
          .get<UnitOfWork>(UNIT_OF_WORK)
          .run(
            elsewhere,
            async () =>
              ok(
                await app
                  .get<RoleGrantReader>(ROLE_GRANT_READER)
                  .grantsOf(elsewhere, [administrator]),
              ),
            { readOnly: true },
          );
        if (!read.ok) throw new Error('the grant read failed');
        expect(read.value.size).toBe(0);

        const context = testCallContext(
          elsewhere,
          testAuthenticatedActor(elsewhere, {
            population: 'admin',
            accountId: administrator,
            sessionId: newId<'Session'>(),
            sellerId: null,
          }),
        );
        const check = app.get<AuthorisationCheck>(AUTHORISATION_CHECK);
        for (const key of [SELLER_ACCESS_VIEW.key, SELLER_ACCESS_APPROVE.key]) {
          await expect(check.check(context, needs(key))).resolves.toMatchObject({
            allowed: false,
          });
        }
      });
    });

    // Last in the file for this Market: it raises a checked-in system role's seed version, a
    // shared row (one system role per scope, so a test cannot bring its own).
    it('upgrades a system role: no key rows, one seed-applied row with empty key lists (Sajad G5)', async () => {
      await seedRoles();
      const owner = await roleRow('seller', 'seller-owner');
      const from = owner.seed_version;
      extra = [];
      ownerSeedVersion = from + 1;
      try {
        await expect(seedRoles()).resolves.toEqual({
          ok: true,
          value: { created: 0, upgraded: 1 },
        });
      } finally {
        ownerSeedVersion = null;
      }

      expect(await roleRow('seller', 'seller-owner')).toMatchObject({
        id: owner.id,
        kind: 'system',
        seed_version: from + 1,
        version: owner.version + 1,
      });
      expect(await keysOf(owner.id)).toEqual([]);
      expect(
        (await auditRowsOf(owner.id)).filter((r) => r.action === 'identity.role.seed-applied'),
      ).toEqual([
        {
          action: 'identity.role.seed-applied',
          before: { seedVersion: from },
          after: { seedVersion: from + 1, addedKeys: [], removedKeys: [] },
        },
      ]);
    });
  },
);

// Slice I-1a (catalog request I-1; Ali 2026-10-09, condition "worker registry"): the
// `identity.seed-roles` job as the `worker` role runs it. The graph is built for APP_ROLE=worker
// and bootstrapped as `startWorker` does before `WorkerRuntime.start()`; the job then runs
// through the real Scheduler, as the runtime's first tick (`runAtStart`) runs it. The seed
// re-checks every key against the sealed registry on each run, so a worker that had not
// registered catalog's catalogue would fail the job with `unknown-key` for every Market.
//
// It lives in this file, after the per-Market suites, so that it runs serially with them: its
// reset puts the shared catalogue-moderator rows back at version 1 for a moment, and the suites
// above assert every checked-in role's version and keys and exact `upgraded` counts (Hassan,
// Sajad on PR #218). Other files only seed the same shared roles; this block asserts what holds
// whichever run applies the upgrade: the job fails for no Market, the role ends at version 2
// with the key, and exactly one v1 -> v2 seed-applied row names the key. The reset is one
// transaction, so no concurrent seed ever sees version 1 with the key or version 2 without it.

const EDIT = CATALOG_PLATFORM_PRODUCT_EDIT.key;

describe('identity.seed-roles in the worker role (slice I-1a; database integration)', () => {
  let worker: INestApplicationContext;
  let sql: Client;
  let logs: jest.SpyInstance[];

  beforeAll(async () => {
    worker = await (
      await Test.createTestingModule({
        imports: [
          AppModule.register({
            config: testAppConfig({ APP_ROLE: 'worker', DATABASE_URL: testDatabaseUrl() }),
            logDestination: pino.destination(devNull),
          }),
        ],
      }).compile()
    ).init();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await worker.close();
  });
  beforeEach(() => {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const runSeedJob = () => worker.get(Scheduler).runJobOnce(SEED_ROLES_JOB);

  async function moderatorOf(marketId: string) {
    const { rows } = await sql.query<{ id: string; seed_version: number }>(
      `SELECT id, seed_version FROM identity.roles
        WHERE market_id = $1 AND scope = 'platform' AND seed_code = 'catalogue-moderator'`,
      [marketId],
    );
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }
  async function keysOf(marketId: string, roleId: string): Promise<string[]> {
    const { rows } = await sql.query<{ permission_key: string }>(
      `SELECT permission_key FROM identity.role_permissions
        WHERE market_id = $1 AND role_id = $2 ORDER BY permission_key`,
      [marketId, roleId],
    );
    return rows.map((r) => r.permission_key);
  }
  async function upgradeRowsOf(marketId: string, roleId: string) {
    const { rows } = await sql.query<{ before: unknown; after: unknown }>(
      `SELECT before, after FROM platform.audit_log
        WHERE market_id = $1 AND target_id = $2 AND action = 'identity.role.seed-applied'
          AND before->>'seedVersion' = '1' AND after->>'seedVersion' = '17'
        ORDER BY occurred_at`,
      [marketId, roleId],
    );
    return rows;
  }

  it("the worker has catalog's keys in its sealed registry before the job can run", () => {
    const registry = worker.get(PermissionRegistry);
    expect(registry.sealed).toBe(true);
    expect(registry.get(EDIT)).toMatchObject({ key: EDIT, scope: 'platform', protected: false });
  });

  it('upgrades a Market seeded at catalogue-moderator version 1 to 17 with the keys, in every hosted Market', async () => {
    // Every hosted Market has its roles (first run creates them, if no other file did yet).
    await expect(runSeedJob()).resolves.toEqual({ outcome: 'ran', failedMarkets: [] });

    const earlier = new Map<string, number>();
    for (const code of TEST_MARKETS) {
      const role = await moderatorOf(code);
      earlier.set(code, (await upgradeRowsOf(code, role.id)).length);
      // Put the Market back as the previous build left it, in one transaction: version 1,
      // without the key.
      await sql.query('BEGIN');
      try {
        await sql.query(
          `UPDATE identity.roles SET seed_version = 1 WHERE market_id = $1 AND id = $2`,
          [code, role.id],
        );
        await sql.query(
          `DELETE FROM identity.role_permissions
            WHERE market_id = $1 AND role_id = $2 AND permission_key = ANY($3)`,
          [
            code,
            role.id,
            [
              'catalog.attribute-suggestion.decide',
              'catalog.attribute.view',
              'catalog.category-proposal.decide',
              'catalog.category-tree.edit',
              'catalog.category-tree.view',
              'catalog.platform-import.run',
              EDIT,
              'catalog.product.approve',
              'catalog.product.delete',
              'catalog.product.pause',
              'catalog.product.view',
              'catalog.saved-filter.share',
              'catalog.variant-request.review',
              'catalog.variant.view',
              'sellers.seller.view',
              'pricing.price-hold.view',
              'certification.type.view',
              'certification.claim-policy.view',
              'certification.product-certificate.view',
              'sellers.seller-settings.edit',
            ],
          ],
        );
        await sql.query('COMMIT');
      } catch (error) {
        await sql.query('ROLLBACK');
        throw error;
      }
      expect(await keysOf(code, role.id)).toEqual(['identity.seller-access.view']);
    }

    // No Market fails: a worker without catalog's keys would refuse the run as unknown-key.
    await expect(runSeedJob()).resolves.toEqual({ outcome: 'ran', failedMarkets: [] });

    for (const code of TEST_MARKETS) {
      const role = await moderatorOf(code);
      expect(role.seed_version).toBe(17);
      expect(await keysOf(code, role.id)).toEqual([
        'catalog.attribute-suggestion.decide',
        'catalog.attribute.view',
        'catalog.category-proposal.decide',
        'catalog.category-tree.edit',
        'catalog.category-tree.view',
        'catalog.platform-import.run',
        EDIT,
        'catalog.product.approve',
        'catalog.product.delete',
        'catalog.product.pause',
        'catalog.product.view',
        'catalog.saved-filter.share',
        'catalog.variant-request.review',
        'catalog.variant.view',
        'certification.claim-policy.view',
        'certification.product-certificate.view',
        'certification.type.view',
        'identity.seller-access.view',
        'pricing.price-hold.view',
        'sellers.seller-settings.edit',
        'sellers.seller.view',
      ]);
      const rows = await upgradeRowsOf(code, role.id);
      expect(rows).toHaveLength(earlier.get(code)! + 1);
      expect(rows.at(-1)).toEqual({
        before: { seedVersion: 1 },
        after: {
          seedVersion: 17,
          addedKeys: [
            'catalog.attribute-suggestion.decide',
            'catalog.attribute.view',
            'catalog.category-proposal.decide',
            'catalog.category-tree.edit',
            'catalog.category-tree.view',
            'catalog.platform-import.run',
            EDIT,
            'catalog.product.approve',
            'catalog.product.delete',
            'catalog.product.pause',
            'catalog.product.view',
            'catalog.saved-filter.share',
            'catalog.variant-request.review',
            'catalog.variant.view',
            'certification.claim-policy.view',
            'certification.product-certificate.view',
            'certification.type.view',
            'pricing.price-hold.view',
            'sellers.seller-settings.edit',
            'sellers.seller.view',
          ],
          removedKeys: [],
        },
      });
    }
  });
});
