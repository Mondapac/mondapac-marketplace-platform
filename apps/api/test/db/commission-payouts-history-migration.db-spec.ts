import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { applyMigrationsBefore, migrationSql } from './migration-support';
import { migrationDatabaseUrl } from './test-database';

// Migration 20261225190800_payout_state_history on payouts that exist already, in a database of its
// own: each gets the steps its row still knows and none that would be a guess, and the way down is
// open until a step is recorded.

const MIGRATION = '20261225190800_payout_state_history';
const DAY = (n: number) => `2026-10-${String(n).padStart(2, '0')}T00:00:00.000Z`;

/** The states each stored payout walked; `mark` is the approval of a part that stays queued. */
const PATHS = {
  waiting: ['awaiting-approval'],
  approved: ['awaiting-approval', 'approved'],
  cancelled: ['awaiting-approval', 'voided'],
  expired: ['awaiting-approval', 'approved', 'voided'],
  'paid by hand': ['awaiting-approval', 'approved', 'instructing', 'instructed', 'paid'],
  sending: ['instructing'],
  fenced: ['instructing', 'fence'],
  given_up: ['instructing', 'fence', 'not-sent'],
  paid: ['instructing', 'instructed', 'paid'],
  netted: ['settled-by-netting'],
  'part 1': ['awaiting-approval', 'approved', 'instructing', 'instructed', 'paid'],
  'part 2': ['queued', 'mark', 'approved', 'instructing', 'instructed'],
  'part 3': ['queued', 'mark'],
} as const;
type Name = keyof typeof PATHS;

/** Version, state, day and whether the admin is named; the steps nobody kept a time of are absent. */
const EXPECTED: Record<Name, readonly (readonly [number, string, number, boolean])[]> = {
  waiting: [[1, 'awaiting-approval', 1, false]],
  approved: [
    [1, 'awaiting-approval', 1, false],
    [2, 'approved', 2, true],
  ],
  cancelled: [
    [1, 'awaiting-approval', 1, false],
    [2, 'voided', 2, false],
  ],
  expired: [
    [1, 'awaiting-approval', 1, false],
    [2, 'approved', 2, true],
    [3, 'voided', 3, false],
  ],
  'paid by hand': [
    [1, 'awaiting-approval', 1, false],
    [2, 'approved', 2, true],
    [3, 'instructing', 3, false],
    [5, 'paid', 5, false],
  ],
  sending: [[1, 'instructing', 1, false]],
  fenced: [[2, 'instructing', 1, false]],
  given_up: [
    [1, 'instructing', 1, false],
    [3, 'not-sent', 3, false],
  ],
  paid: [
    [1, 'instructing', 1, false],
    [3, 'paid', 3, false],
  ],
  netted: [[1, 'settled-by-netting', 1, false]],
  'part 1': [
    [1, 'awaiting-approval', 1, false],
    [2, 'approved', 2, true],
    [3, 'instructing', 3, false],
    [5, 'paid', 5, false],
  ],
  'part 2': [
    [1, 'queued', 1, false],
    [4, 'instructing', 4, false],
    [5, 'instructed', 5, false],
  ],
  // Its approval is on the payout, and no state it entered.
  'part 3': [[2, 'queued', 1, false]],
};
const NAMES = Object.keys(PATHS) as Name[];
const ENDED = ['voided', 'failed', 'not-sent'];

describe('payout state history migration (database integration)', () => {
  const name = `history_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const ADMIN = randomUUID();
  let admin: Client;
  let owner: Client;
  const payouts = new Map<string, string>();

  const walk = async (id: string, steps: readonly string[]) => {
    for (const [index, step] of steps.entries()) {
      const day = DAY(index + 2);
      const approves = step === 'mark' || (step === 'approved' && steps[0] !== 'mark');
      const sets = [
        'version = version + 1',
        ...(step === 'mark' || step === 'fence'
          ? []
          : [`state = '${step}'`, `state_changed_at = '${day}'`]),
        ...(approves
          ? [
              `approved_by = '${ADMIN}'`,
              `approved_at = '${day}'`,
              'approved_transfer_minor = transfer_minor',
            ]
          : []),
        ...(step === 'fence' ? [`abandoned_at = '${day}'`] : []),
        ...(step === 'instructing' ? [`instructing_at = '${day}'`] : []),
        ...(step === 'instructed' ? ['transfer_execution_id = gen_random_uuid()'] : []),
        ...(ENDED.includes(step) ? ["outcome_code = 'ended'"] : []),
      ];
      await owner.query(`UPDATE commission_payouts.payouts SET ${sets.join(', ')} WHERE id = $1`, [
        id,
      ]);
    }
  };
  const store = async (marketId: string, currency: string) => {
    const splitId = randomUUID();
    const splitSeller = randomUUID();
    await owner.query('BEGIN');
    for (const key of NAMES) {
      const id = randomUUID();
      const partNo = key.startsWith('part ') ? Number(key.slice(5)) : null;
      const sellerId = partNo === null ? randomUUID() : splitSeller;
      const born = PATHS[key][0];
      const auto = born === 'instructing' || born === 'settled-by-netting';
      await owner.query(
        `INSERT INTO commission_payouts.payouts (id, market_id, tenant_id, seller_id, currency,
           gross_minor, netted_minor, transfer_minor, approval_mode, approval_reason, minimum_minor,
           slot_at, state, instructing_at, created_at, state_changed_at, version,
           split_id, part_no, part_count, split_total_minor, limit_minor)
         VALUES ($1, $2, 'default', $3, $4, 10000, $5, 10000 - $5::bigint, $6, $7, 1, $8, $9, $10,
           $8, $8, 1, $11, $12, $13, $14, $15)`,
        [
          id,
          marketId,
          sellerId,
          currency,
          born === 'settled-by-netting' ? 10000 : 0,
          auto ? 'AUTO' : 'MANUAL',
          auto ? null : partNo === null ? 'terms' : 'above-limit',
          DAY(1),
          born,
          born === 'instructing' ? DAY(1) : null,
          ...(partNo === null
            ? [null, null, null, null, null]
            : [splitId, partNo, 3, 30000, 10000]),
        ],
      );
      await owner.query(
        `INSERT INTO commission_payouts.payout_items
           (market_id, tenant_id, payout_id, seller_id, seller_order_id, currency, amount_minor)
         VALUES ($1, 'default', $2, $3, $4, $5, 10000)`,
        [marketId, id, sellerId, randomUUID(), currency],
      );
      payouts.set(`${marketId}/${key}`, id);
    }
    // Later parts keep the approval of the first, so the parts are walked in one unit.
    for (const key of NAMES) await walk(payouts.get(`${marketId}/${key}`)!, PATHS[key].slice(1));
    await owner.query('COMMIT');
  };
  const history = async (payoutId: string) => {
    const { rows } = await owner.query<{
      version: number;
      to_state: string;
      occurred_at: Date;
      actor_account_id: string | null;
      code: string | null;
      from_state: string | null;
      backfilled: boolean;
    }>(
      `SELECT * FROM commission_payouts.payout_state_history WHERE payout_id = $1 ORDER BY version`,
      [payoutId],
    );
    return rows;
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
    await store('AU', 'AUD');
    await store('ZZ', 'JPY');
    await owner.query(migrationSql(MIGRATION));
  }, 120_000);
  afterAll(async () => {
    await owner.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.end();
  });

  it.each(NAMES)('gives a stored payout (%s) the steps it still knows', async (key) => {
    for (const marketId of ['AU', 'ZZ']) {
      const rows = await history(payouts.get(`${marketId}/${key}`)!);
      expect(
        rows.map((row) => [
          row.version,
          row.to_state,
          row.occurred_at.getUTCDate(),
          row.actor_account_id === ADMIN,
        ]),
      ).toEqual(EXPECTED[key]);
      expect(rows.every((row) => row.backfilled && row.from_state === null)).toBe(true);
      expect(rows.map((row) => row.code)).toEqual(
        rows.map((row) => (ENDED.includes(row.to_state) ? 'ended' : null)),
      );
    }
  });

  it('goes down and up again, and not down once a step is recorded', async () => {
    await owner.query(migrationSql(MIGRATION, 'down.sql'));
    // Without the history a payout still moves.
    await owner.query(
      `UPDATE commission_payouts.payouts SET state = 'voided', outcome_code = 'ended',
         state_changed_at = now(), version = version + 1 WHERE id = $1`,
      [payouts.get('AU/waiting')],
    );
    await owner.query(migrationSql(MIGRATION));
    expect(await history(payouts.get('AU/waiting')!)).toHaveLength(2);

    await owner.query(
      `UPDATE commission_payouts.payouts SET state = 'voided', outcome_code = 'ended',
         state_changed_at = now(), version = version + 1 WHERE id = $1`,
      [payouts.get('ZZ/waiting')],
    );
    await expect(owner.query(migrationSql(MIGRATION, 'down.sql'))).rejects.toThrow(
      /cannot be reversed/,
    );
    await owner.query('ROLLBACK');
    expect(await history(payouts.get('ZZ/waiting')!)).toMatchObject([
      { backfilled: true },
      { backfilled: false, from_state: 'awaiting-approval', to_state: 'voided' },
    ]);
  });
});
