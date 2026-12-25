import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { applyMigrationsBefore, migrationSql } from './migration-support';
import { migrationDatabaseUrl } from './test-database';

// Migration 20261225186510_promotions_points_coupons on rows that exist already: they pass its CHECKs
// unchanged, its down brings the old shape back, and it does not go down over a coupon made from
// points, which the older code would give wrongly. The spec has a database of its own.

const MIGRATION = '20261225186510_promotions_points_coupons';

describe('promotions points coupons migration (database integration)', () => {
  const name = `pointscoupons_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;

  /** A promotion of generated codes: an admin's, or the one kept for the coupons of points. */
  const insert = (purpose: 'POINTS_REWARD' | null) =>
    owner.query(
      `INSERT INTO promotions.promotions (id, market_id, tenant_id, type, status, name, funding,
         combinable, starts_at, test_mode, special_campaign, prior_approved, currency, reward_kind,
         reward_amount_minor, budget_minor, created_by_account_id, created_at, updated_at
         ${purpose === null ? '' : ', system_purpose'})
       VALUES ($1, 'AU', 'default', 'BATCH_CODE', 'ACTIVE', 'Codes', 'PLATFORM', true,
         '2026-10-01Z', false, false, true, 'AUD', 'FIXED', 500, $2, $3, now(), now()
         ${purpose === null ? '' : `, '${purpose}'`})`,
      purpose === null ? [randomUUID(), 100000, randomUUID()] : [randomUUID(), null, null],
    );

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    const ownerUrl = new URL(migrationDatabaseUrl());
    ownerUrl.pathname = `/${name}`;
    owner = new Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    await applyMigrationsBefore(owner, MIGRATION);
  });
  afterAll(async () => {
    await owner?.end();
    await admin?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin?.end();
  });

  it('keeps the stored promotions, goes down and up again, and stays up over a points coupon', async () => {
    const stored = async () =>
      (await owner.query('SELECT to_jsonb(p) AS row FROM promotions.promotions p')).rows as {
        row: object;
      }[];
    await insert(null);
    const before = await stored();
    await owner.query(migrationSql(MIGRATION));
    expect(await stored()).toEqual([{ row: { ...before[0]!.row, system_purpose: null } }]);
    await owner.query(migrationSql(MIGRATION, 'down.sql'));
    expect(await stored()).toEqual(before);

    await owner.query(migrationSql(MIGRATION));
    await insert('POINTS_REWARD');
    await expect(owner.query(migrationSql(MIGRATION, 'down.sql'))).rejects.toThrow(
      /made from points: cannot go down/,
    );
    expect(await stored()).toHaveLength(2);
  });
});
