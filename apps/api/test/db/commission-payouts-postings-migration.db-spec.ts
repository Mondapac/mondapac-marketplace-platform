import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { applyMigrationsBefore, migrationSql } from './migration-support';
import { migrationDatabaseUrl } from './test-database';

// Migration 20261225190200_payout_postings on payouts that exist already, in a database of its own:
// every state gets the journal rows it went through, a payout that moved no money gets none, and the
// way down is open until a late transfer is posted.

const MIGRATION = '20261225190200_payout_postings';

/** The states a payout walks to reach the last one; the first is the one it is stored in. */
const PATHS = {
  pending: ['pending'],
  'awaiting-approval': ['awaiting-approval'],
  approved: ['awaiting-approval', 'approved'],
  voided: ['awaiting-approval', 'voided'],
  instructing: ['instructing'],
  instructed: ['instructing', 'instructed'],
  paid: ['instructing', 'instructed', 'paid'],
  failed: ['instructing', 'instructed', 'failed'],
  'not-sent': ['instructing', 'not-sent'],
  'settled-by-netting': ['settled-by-netting'],
} as const;
type State = keyof typeof PATHS;

const INSTRUCTED = ['payout-instructed', '10000', '-9000', '-1000', '0'];
const UNWOUND = ['payout-unwound', '-10000', '9000', '1000', '0'];
const EXPECTED: Record<State, readonly (readonly string[])[]> = {
  pending: [],
  'awaiting-approval': [],
  approved: [],
  voided: [],
  instructing: [INSTRUCTED],
  instructed: [INSTRUCTED],
  paid: [INSTRUCTED, ['transfer-settled', '0', '9000', '0', '-9000']],
  failed: [INSTRUCTED, UNWOUND],
  'not-sent': [INSTRUCTED, UNWOUND],
  'settled-by-netting': [['payout-netting', '10000', '0', '-10000', '0']],
};
const STATES = Object.keys(PATHS) as State[];

describe('payout postings migration (database integration)', () => {
  const name = `postings_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;
  const payouts = new Map<string, string>();

  const store = async (marketId: string, currency: string, state: State) => {
    const id = randomUUID();
    const sellerId = randomUUID();
    const [born, ...steps] = PATHS[state];
    const manual = born === 'awaiting-approval';
    const netted = born === 'settled-by-netting' ? 10000 : 1000;
    await owner.query('BEGIN');
    await owner.query(
      `INSERT INTO commission_payouts.payouts (id, market_id, tenant_id, seller_id, currency,
         gross_minor, netted_minor, transfer_minor, approval_mode, approval_reason, minimum_minor,
         slot_at, state, instructing_at, created_at, state_changed_at, version)
       VALUES ($1, $2, 'default', $3, $4, 10000, $5, 10000 - $5::bigint, $6, $7, 1, '2026-10-01Z',
         $8, $9, '2026-10-01Z', '2026-10-01Z', 1)`,
      [
        id,
        marketId,
        sellerId,
        currency,
        netted,
        manual ? 'MANUAL' : 'AUTO',
        manual ? 'terms' : null,
        born,
        born === 'instructing' ? '2026-10-01T00:00:00Z' : null,
      ],
    );
    await owner.query(
      `INSERT INTO commission_payouts.payout_items
         (market_id, tenant_id, payout_id, seller_id, seller_order_id, currency, amount_minor)
       VALUES ($1, 'default', $2, $3, $4, $5, 10000)`,
      [marketId, id, sellerId, randomUUID(), currency],
    );
    await owner.query('COMMIT');
    for (const [index, step] of steps.entries()) {
      await owner.query(
        `UPDATE commission_payouts.payouts SET state = $2::text, version = version + 1,
           state_changed_at = $3,
           transfer_execution_id = CASE WHEN $2::text = 'instructed' THEN gen_random_uuid()
             ELSE transfer_execution_id END,
           approved_by = CASE WHEN $2::text = 'approved' THEN gen_random_uuid() END,
           approved_at = CASE WHEN $2::text = 'approved' THEN now() END,
           approved_transfer_minor = CASE WHEN $2::text = 'approved' THEN transfer_minor END,
           outcome_code = CASE WHEN $2::text IN ('voided', 'failed', 'not-sent') THEN 'ended' END
         WHERE id = $1`,
        [id, step, `2026-10-0${index + 2}T00:00:00Z`],
      );
    }
    payouts.set(`${marketId}/${state}`, id);
  };
  const journal = async (payoutId: string) => {
    const { rows } = await owner.query<Record<string, string>>(
      `SELECT kind, payable_minor, in_transit_minor, receivable_minor, cash_minor
         FROM commission_payouts.payout_postings WHERE payout_id = $1 ORDER BY posted_at`,
      [payoutId],
    );
    return rows.map((row) => Object.values(row));
  };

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
    for (const state of STATES) {
      await store('AU', 'AUD', state);
      await store('ZZ', 'JPY', state);
    }
    await owner.query(migrationSql(MIGRATION));
  }, 120_000);
  afterAll(async () => {
    await owner.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.end();
  });

  it.each(STATES)('gives a stored payout that is %s the rows it went through', async (state) => {
    for (const marketId of ['AU', 'ZZ']) {
      expect(await journal(payouts.get(`${marketId}/${state}`)!)).toEqual(EXPECTED[state]);
    }
  });

  it('takes the time and the transfer from the payout', async () => {
    const { rows } = await owner.query<{ same: boolean }>(
      `SELECT j.posted_at = CASE j.kind WHEN 'payout-instructed' THEN p.instructing_at
                ELSE p.state_changed_at END
          AND j.transfer_execution_id IS NOT DISTINCT FROM
              CASE j.kind WHEN 'transfer-settled' THEN p.transfer_execution_id END AS same
         FROM commission_payouts.payout_postings j
         JOIN commission_payouts.payouts p ON p.market_id = j.market_id AND p.id = j.payout_id`,
    );
    expect(rows).toHaveLength(18);
    expect(rows.every((row) => row.same)).toBe(true);
  });

  it('goes down and up again, and not down once a late transfer is posted', async () => {
    await owner.query(migrationSql(MIGRATION, 'down.sql'));
    const id = payouts.get('AU/approved')!;
    // Without the journal a payout still moves.
    await owner.query(
      `UPDATE commission_payouts.payouts SET state = 'instructing', instructing_at = now(),
         state_changed_at = now(), version = version + 1 WHERE id = $1`,
      [id],
    );
    await owner.query(migrationSql(MIGRATION));
    expect(await journal(id)).toEqual([INSTRUCTED]);

    await owner.query(
      `INSERT INTO commission_payouts.payout_postings
       SELECT market_id, id, 'transfer-after-abandon', 1, tenant_id, seller_id, currency, 0, 0,
              transfer_minor, -transfer_minor, gen_random_uuid(), now()
         FROM commission_payouts.payouts WHERE id = $1`,
      [payouts.get('ZZ/not-sent')],
    );
    await expect(owner.query(migrationSql(MIGRATION, 'down.sql'))).rejects.toThrow(
      /cannot be reversed/,
    );
    await owner.query('ROLLBACK');
    expect(await journal(payouts.get('ZZ/not-sent')!)).toHaveLength(3);
  });
});
