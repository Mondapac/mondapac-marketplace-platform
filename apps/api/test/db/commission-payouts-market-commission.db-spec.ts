import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { holdMarketCommissionTable } from './market-commission-table';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The Market's dated commission values (ADR-0077) as the application role, in both Market fixtures:
// the read, the chain of versions, and what the guard trigger refuses to everybody. The trigger reads
// the clock of the database, so starts lie in 2099; a started version is put in by the owner.

const CHECK = '23514';
const REFUSED = '23001';
const UNIQUE = '23505';
const DENIED = '42501';
const REASON = 'Agreed for the new season.';
const FUTURE = '2099-01-01T00:00:00Z';

interface Version {
  readonly market_id?: string;
  readonly setting: string;
  readonly rate_bps?: number | null;
  readonly reduction_bps?: number | null;
  readonly floor_bps?: number | null;
  readonly months?: number | null;
  readonly lead_days?: number | null;
  readonly starts_at?: string | null;
  readonly supersedes_id?: string | null;
  readonly created_at?: string;
  readonly scheduled_by?: string | null;
  readonly reason?: string | null;
}

describe.each(TEST_MARKETS)('market commission versions in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-26T10:00:00Z')));
  const by = ids.next<'Account'>();
  let db: Persistence;
  let repository: PrismaMarketCommissionRepository;
  let sql: Client;
  let owner: Client;

  /** The owner empties the table between tests: the guards stop everybody else, and it too. */
  const unguarded = async (work: () => Promise<unknown>) => {
    await owner.query('BEGIN');
    await owner.query(
      'ALTER TABLE commission_payouts.market_commission_versions DISABLE TRIGGER USER',
    );
    await work();
    await owner.query(
      'ALTER TABLE commission_payouts.market_commission_versions ENABLE TRIGGER USER',
    );
    await owner.query('COMMIT');
  };
  const clean = () =>
    unguarded(() =>
      owner.query(
        'DELETE FROM commission_payouts.market_commission_versions WHERE market_id = $1',
        [market.marketId],
      ),
    );

  beforeAll(async () => {
    db = createPersistence();
    repository = new PrismaMarketCommissionRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    await holdMarketCommissionTable(owner);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await db.close();
    await sql.end();
    await owner.end();
  });

  const insert = async (version: Version, client: Client = sql): Promise<string> => {
    const id = ids.next<'MarketCommissionVersion'>();
    const row = {
      id,
      market_id: market.marketId,
      tenant_id: market.tenantId,
      created_at: Temporal.Now.instant().toString(),
      ...version,
    };
    const names = Object.keys(row);
    await client.query(
      `INSERT INTO commission_payouts.market_commission_versions (${names.join(', ')})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  };
  const decidedAt: unknown = expect.any(Temporal.Instant);
  const decided = { scheduled_by: by, reason: REASON };
  /** A first version may only stand with a follower: here one that is cancelled again at once. */
  const first = async (value: Version = { setting: 'general-rate', rate_bps: 1500 }) => {
    await sql.query('BEGIN');
    try {
      const id = await insert(value);
      await cancel(await insert({ ...value, starts_at: FUTURE, supersedes_id: id, ...decided }));
      await sql.query('COMMIT');
      return id;
    } catch (error) {
      await sql.query('ROLLBACK');
      throw error;
    }
  };
  const next = (supersedes: string, over: Partial<Version> = {}, client?: Client) =>
    insert(
      {
        setting: 'general-rate',
        rate_bps: 1700,
        starts_at: FUTURE,
        supersedes_id: supersedes,
        ...decided,
        ...over,
      },
      client,
    );
  const cancel = (id: string, at = Temporal.Now.instant().toString()) =>
    sql.query(
      `UPDATE commission_payouts.market_commission_versions
       SET cancelled_at = $2, cancelled_by = $3, cancel_reason = $4 WHERE id = $1`,
      [id, at, by, REASON],
    );
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const read = async (target: MarketContext) => {
    const result: Result<
      Awaited<ReturnType<typeof repository.versions>>,
      never
    > = await db.unitOfWork.run(target, async () => ok(await repository.versions(target)));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  it('reads the uncancelled versions of its own Market, and nothing while there are none', async () => {
    expect(await read(market)).toEqual({ generalRate: [], exclusiveRule: [] });
    const before = await first();
    await next(before);
    const rule = await first({
      setting: 'exclusive-customer',
      reduction_bps: 5000,
      floor_bps: 300,
      months: 12,
    });
    const off = { setting: 'exclusive-customer', rate_bps: null };
    await next(rule, off);
    const stored = await read(market);
    expect(stored.generalRate).toHaveLength(2);
    expect(stored.generalRate).toEqual(
      expect.arrayContaining([
        { startsAt: null, value: 1500, decidedAt },
        { startsAt: Temporal.Instant.from(FUTURE), value: 1700, decidedAt },
      ]),
    );
    expect(stored.exclusiveRule).toEqual(
      expect.arrayContaining([
        { startsAt: null, value: { reductionBps: 5000, floorBps: 300, months: 12 }, decidedAt },
        { startsAt: Temporal.Instant.from(FUTURE), value: null, decidedAt },
      ]),
    );
    expect(await read(other)).toEqual({ generalRate: [], exclusiveRule: [] });
  });

  it('holds one change waiting: a second needs the first cancelled or started', async () => {
    const before = await first();
    const waiting = await next(before);
    expect(await codeOf(next(before))).toBe(UNIQUE);
    expect(await codeOf(next(waiting))).toBe(REFUSED);
    expect(await codeOf(cancel(waiting))).toBe('allowed');
    expect((await read(market)).generalRate).toEqual([{ startsAt: null, value: 1500, decidedAt }]);
    expect(await codeOf(next(waiting))).toBe(REFUSED);
    expect(await codeOf(next(before))).toBe('allowed');
  });

  it('continues from a version that has started, which can no longer be cancelled', async () => {
    const before = await first();
    let started = '';
    await unguarded(async () => {
      started = await next(
        before,
        { starts_at: '2020-02-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z' },
        owner,
      );
    });
    expect(await codeOf(cancel(started))).toBe(REFUSED);
    expect(await codeOf(next(started, { rate_bps: 1400 }))).toBe('allowed');
  });

  it('lets one of two admins who schedule at the same time win', async () => {
    const before = await first();
    const second = new Client({ connectionString: testDatabaseUrl() });
    await second.connect();
    try {
      await sql.query('BEGIN');
      await next(before);
      const later = codeOf(next(before, { rate_bps: 1800 }, second));
      await sql.query('COMMIT');
      expect(await later).toBe(UNIQUE);
    } finally {
      await second.end();
    }
  });

  it('refuses a second first version, a version without one, and one of another setting or Market', async () => {
    const before = await first();
    expect(await codeOf(first({ setting: 'general-rate', rate_bps: 1600 }))).toBe(UNIQUE);
    expect(await codeOf(next(ids.next<'MarketCommissionVersion'>()))).toBe(REFUSED);
    expect(await codeOf(next(before, { supersedes_id: null }))).toBe(REFUSED);
    // The guard finds a started version by its id; the foreign key holds the Market and the setting.
    const FOREIGN = '23503';
    expect(await codeOf(next(before, { setting: 'exclusive-customer', rate_bps: null }))).toBe(
      FOREIGN,
    );
    expect(await codeOf(next(before, { market_id: other.marketId }))).toBe(FOREIGN);
  });

  it('refuses a first version that nothing follows, at commit', async () => {
    expect(await codeOf(insert({ setting: 'general-rate', rate_bps: 3000 }))).toBe(REFUSED);
    expect(await read(market)).toEqual({ generalRate: [], exclusiveRule: [] });
  });

  it('refuses a decision or a cancellation that is not dated now, and a start without an end', async () => {
    const before = await first();
    const now = Temporal.Now.instant();
    const early = now.subtract({ minutes: 6 }).toString();
    const late = now.add({ minutes: 2 }).toString();
    for (const at of [early, late]) {
      expect(await codeOf(next(before, { created_at: at }))).toBe(REFUSED);
    }
    expect(await codeOf(next(before, { starts_at: 'infinity' }))).toBe(CHECK);
    const waiting = await next(before);
    for (const at of [early, late]) expect(await codeOf(cancel(waiting, at))).toBe(REFUSED);
  });

  it('refuses a start in the past or within the minute', async () => {
    const before = await first();
    const soon = Temporal.Now.instant().add({ seconds: 30 }).toString();
    expect(await codeOf(next(before, { starts_at: '2026-12-26T10:00:01Z' }))).toBe(REFUSED);
    expect(await codeOf(next(before, { starts_at: soon }))).toBe(REFUSED);
  });

  it.each<[string, Partial<Version>]>([
    ['a rate over 30 %', { rate_bps: 3001 }],
    ['a negative rate', { rate_bps: -1 }],
    ['a general rate without a rate', { rate_bps: null }],
    ['a general rate with a rule', { months: 12 }],
    ['an unknown setting', { setting: 'other' }],
    ['a short reason', { reason: 'too short' }],
    ['a change nobody decided', { scheduled_by: null }],
  ])('refuses %s', async (_what, over) => {
    const before = await first();
    expect(await codeOf(next(before, over))).toBe(CHECK);
  });

  it('holds the lead days of disputes apart from the rates, from 1 to 14', async () => {
    const lead = { setting: 'dispute-lead-days', rate_bps: null };
    const before = await first({ setting: 'dispute-lead-days', lead_days: 3 });
    for (const over of [
      { lead_days: null },
      { lead_days: 0 },
      { lead_days: 15 },
      { lead_days: 5, months: 12 },
      { lead_days: 5, rate_bps: 1500 },
    ]) {
      expect(await codeOf(next(before, { ...lead, ...over }))).toBe(CHECK);
    }
    await next(before, { ...lead, lead_days: 14 });
    const general = await first();
    expect(await codeOf(next(general, { lead_days: 5 }))).toBe(CHECK);
    const rule = { setting: 'exclusive-customer', lead_days: 5 };
    expect(await codeOf(insert(rule))).toBe(CHECK);

    const leadDays = async (target: MarketContext) =>
      db.unitOfWork.run(target, async () => ok(await repository.disputeLeadDays(target)));
    const stored = await leadDays(market);
    expect(stored.ok && stored.value).toHaveLength(2);
    expect(stored.ok && stored.value).toEqual(
      expect.arrayContaining([
        { startsAt: null, value: 3, decidedAt },
        { startsAt: Temporal.Instant.from(FUTURE), value: 14, decidedAt },
      ]),
    );
    expect(await leadDays(other)).toEqual(ok([]));
    // What a checkout reads never touches them.
    expect(await read(market)).toEqual({
      generalRate: [{ startsAt: null, value: 1500, decidedAt }],
      exclusiveRule: [],
    });
  });

  it('refuses half a rule for exclusive customers', async () => {
    const half = { setting: 'exclusive-customer', reduction_bps: 5000, months: 12 };
    expect(await codeOf(insert(half))).toBe(CHECK);
  });

  it('changes, deletes and empties nothing, not even for the owner', async () => {
    const before = await first();
    const waiting = await next(before);
    const table = 'commission_payouts.market_commission_versions';
    expect(await codeOf(sql.query(`UPDATE ${table} SET rate_bps = 1`))).toBe(DENIED);
    expect(await codeOf(sql.query(`DELETE FROM ${table}`))).toBe(DENIED);
    for (const statement of [
      `UPDATE ${table} SET rate_bps = 1 WHERE id = '${waiting}'`,
      `DELETE FROM ${table} WHERE id = '${waiting}'`,
      // CASCADE: without it the foreign key of the recorded starts refuses first.
      `TRUNCATE ${table} CASCADE`,
    ]) {
      expect(await codeOf(owner.query(statement))).toBe(REFUSED);
    }
    expect(await codeOf(cancel(before))).toBe(REFUSED);
    await cancel(waiting);
    expect(await codeOf(cancel(waiting))).toBe(REFUSED);
  });
});
