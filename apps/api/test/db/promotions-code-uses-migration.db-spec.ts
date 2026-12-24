import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { migrationDatabaseUrl, REPO_ROOT } from './test-database';

// Migration 20261225120000_promotions_multi_use_codes on rows that exist already: the codes made
// before it keep their meaning (one order each), the uses there were become rows of
// promotion_code_uses, and its down brings the old columns back. The spec applies to a database of
// its own every earlier migration that promotions stands on, then this one.

const MIGRATIONS = join(REPO_ROOT, 'prisma', 'migrations');
const MIGRATION = '20261225120000_promotions_multi_use_codes';
const read = (folder: string, file = 'migration.sql') =>
  readFileSync(join(MIGRATIONS, folder, file), 'utf8');

describe('promotions code uses migration (database integration)', () => {
  const name = `codeuses_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;
  const promotionId = randomUUID();
  const account = randomUUID();
  const hash = (digit: string) => digit.repeat(64);
  const [free, held, paid, returned] = [hash('a'), hash('b'), hash('c'), hash('d')];
  const orders = { held: randomUUID(), paid: randomUUID(), returned: randomUUID() };

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    const ownerUrl = new URL(migrationDatabaseUrl());
    ownerUrl.pathname = `/${name}`;
    owner = new Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    // Only what touches the promotions schema: no other module's table is read here.
    const folders = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name < MIGRATION)
      .map((entry) => entry.name)
      .filter((folder) => folder.includes('_promotions_'))
      .sort();
    for (const folder of folders) await owner.query(read(folder));

    await owner.query(
      `INSERT INTO promotions.promotions (id, market_id, tenant_id, type, status, name, funding,
         combinable, starts_at, test_mode, special_campaign, prior_approved, currency, reward_kind,
         reward_amount_minor, budget_minor, created_by_account_id, created_at, updated_at)
       VALUES ($1, 'AU', 'default', 'BATCH_CODE', 'ACTIVE', 'Newsletter', 'PLATFORM', true,
         '2026-10-01Z', true, false, false, 'AUD', 'FIXED', 500, 100000, $2, now(), now())`,
      [promotionId, account],
    );
    for (const [code, order] of [
      [free, null],
      [held, orders.held],
      [paid, orders.paid],
      [returned, null],
    ]) {
      await owner.query(
        `INSERT INTO promotions.promotion_batch_codes (market_id, tenant_id, code_hash,
           promotion_id, batch_id, created_at, used_at, redeemed_order_id)
         VALUES ('AU', 'default', $1, $2, $3, '2026-10-02Z',
           CASE WHEN $4::uuid IS NULL THEN NULL ELSE '2026-10-03Z'::timestamptz END, $4)`,
        [code, promotionId, randomUUID(), order],
      );
    }
    for (const [code, order, status] of [
      [held, orders.held, 'RESERVED'],
      [paid, orders.paid, 'CONFIRMED'],
      [returned, orders.returned, 'RELEASED'],
    ]) {
      await owner.query(
        `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key,
           promotion_id, kind, customer_account_id, code_hash, currency, amount_minor,
           seller_share_minor, platform_share_minor, status, reserved_at)
         VALUES ($1, 'AU', 'default', $2, $3::text, $3::uuid, 'PROMOTION', $4, $5, 'AUD', 500, 0, 500,
           'RESERVED', '2026-10-03Z')`,
        [randomUUID(), order, promotionId, account, code],
      );
      if (status !== 'RESERVED') {
        await owner.query(
          `UPDATE promotions.redemptions SET status = $2::text,
             confirmed_at = CASE WHEN $2::text = 'CONFIRMED' THEN '2026-10-04Z'::timestamptz END,
             released_at = CASE WHEN $2::text = 'RELEASED' THEN '2026-10-04Z'::timestamptz END,
             release_reason = CASE WHEN $2::text = 'RELEASED' THEN 'ORDER_CANCELLED' END
           WHERE order_id = $1`,
          [order, status],
        );
      }
    }
  });

  afterAll(async () => {
    await (owner as Client | undefined)?.end();
    await (admin as Client | undefined)?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await (admin as Client | undefined)?.end();
  });

  const codes = async (columns: string) =>
    (
      await owner.query<Record<string, unknown>>(
        `SELECT code_hash, ${columns} FROM promotions.promotion_batch_codes ORDER BY code_hash`,
      )
    ).rows;

  it('keeps every code to one order, turns each use into a row, and goes back', async () => {
    const before = await codes('used_at, redeemed_order_id');
    await owner.query(read(MIGRATION));
    const once = { max_uses: 1, max_uses_per_account: 1 };
    const after = [
      { code_hash: free, ...once, uses: 0 },
      { code_hash: held, ...once, uses: 1 },
      { code_hash: paid, ...once, uses: 1 },
      { code_hash: returned, ...once, uses: 0 },
    ];
    expect(await codes('max_uses, max_uses_per_account, uses')).toEqual(after);
    const uses = await owner.query(
      `SELECT code_hash, order_id, customer_account_id, status
         FROM promotions.promotion_code_uses ORDER BY code_hash`,
    );
    expect(uses.rows).toEqual([
      { code_hash: held, order_id: orders.held, customer_account_id: account, status: 'RESERVED' },
      { code_hash: paid, order_id: orders.paid, customer_account_id: account, status: 'CONFIRMED' },
      {
        code_hash: returned,
        order_id: orders.returned,
        customer_account_id: account,
        status: 'RELEASED',
      },
    ]);

    await owner.query(read(MIGRATION, 'down.sql'));
    expect(await codes('used_at, redeemed_order_id')).toEqual(before);
    await owner.query(read(MIGRATION));
    expect(await codes('max_uses, max_uses_per_account, uses')).toEqual(after);
  });

  it('does not go down while a code for several uses or for a group exists', async () => {
    const down = async () => {
      await owner.query('BEGIN');
      try {
        await owner.query(read(MIGRATION, 'down.sql'));
      } finally {
        await owner.query('ROLLBACK');
      }
    };
    await owner.query(
      `UPDATE promotions.promotions SET segment_kind = 'MANUAL_GROUP', segment_group_id = $1`,
      [randomUUID()],
    );
    await expect(down()).rejects.toThrow(/customer group: cannot go down/);
    await owner.query(
      `INSERT INTO promotions.promotion_batch_codes (market_id, tenant_id, code_hash, promotion_id,
         batch_id, created_at, max_uses)
       VALUES ('AU', 'default', $1, $2, $3, now(), 2)`,
      [hash('e'), promotionId, randomUUID()],
    );
    await expect(down()).rejects.toThrow(/several uses: cannot go down/);
  });
});
