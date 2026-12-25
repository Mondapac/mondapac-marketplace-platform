import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { RateTable } from '../../src/modules/tax/domain/rate-version';
import { ConfigTaxPolicy } from '../../src/modules/tax/infrastructure/config-tax-policy';
import { PrismaRateVersionRepository } from '../../src/modules/tax/infrastructure/prisma-rate-version.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The rate version store as the application role, in both Market fixtures: the life of a version, what
// the guard trigger refuses to everybody, one start per Market, the lock that serialises the writers
// and never a read across Markets. The trigger reads the clock of the database, so the starts here lie
// in the year 2099, one per test. The migration of the strategies before has a spec of its own.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const REASON = 'Agreed with the tax adviser.';
const CHECK = '23514';
const REFUSED = '23001';

describe.each(TEST_MARKETS)('rate version store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const categories = new ConfigTaxPolicy(markets).settings(market)!.categoryCodes;
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const by = ids.next<'Account'>();
  const rates: RateTable = {
    categoryRatesBps: Object.fromEntries(categories.map((category, i) => [category, 100 * i])),
    deliveryRateBps: 700,
    commissionRateBps: 800,
    defaultRateBps: 900,
  };
  let db: Persistence;
  let versions: PrismaRateVersionRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    versions = new PrismaRateVersionRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string; name?: string }) => error.code ?? error.name,
    );
  const day = (text: string) => Temporal.Instant.from(`${text}T00:00:00Z`);
  const draft = async (startsAt: Temporal.Instant | null): Promise<Id<'TaxStrategy'>> => {
    const id = ids.next<'TaxStrategy'>();
    const start =
      startsAt === null ? ({ now: true } as const) : { now: false as const, at: startsAt };
    await value(market, () =>
      versions.insertDraft(market, { id, name: 'Version', rates, start, at: NOW, by }),
    );
    return id;
  };
  const schedule = (id: Id<'TaxStrategy'>, startsAt: Temporal.Instant, expectedVersion = 1) =>
    value(market, () =>
      versions.schedule(market, { id, expectedVersion, at: NOW, by, startsAt, reason: REASON }),
    );
  const cancel = (id: Id<'TaxStrategy'>, expectedVersion = 2) =>
    value(market, () =>
      versions.cancel(market, { id, expectedVersion, at: NOW, by, reason: REASON }),
    );
  const find = (id: Id<'TaxStrategy'>) => value(market, () => versions.find(market, id));

  it('keeps a version from draft to cancelled, and never reads across Markets', async () => {
    const start = day('2099-01-01');
    const id = await draft(null);
    expect(await find(id)).toMatchObject({
      status: 'draft',
      version: 1,
      rates,
      startsAt: null,
      startsNow: true,
      unnamedCategoryRateBps: null,
    });
    await value(market, () =>
      versions.saveDraft(market, {
        id,
        expectedVersion: 1,
        name: 'Changed',
        rates: { ...rates, deliveryRateBps: 0 },
        start: { now: false, at: start },
        at: NOW,
        by,
      }),
    );
    await schedule(id, start, 2);
    expect(await find(id)).toMatchObject({
      status: 'scheduled',
      version: 3,
      name: 'Changed',
      rates: { deliveryRateBps: 0 },
      scheduledBy: by,
      scheduleReason: REASON,
    });
    const ms = (n: number) => start.add({ milliseconds: n });
    const inForce = (at: Temporal.Instant) => value(market, () => versions.inForceAt(market, at));
    expect((await inForce(ms(-1)))?.id).not.toBe(id);
    expect((await inForce(start))?.id).toBe(id);
    const listed = await value(market, () => versions.list(market, 200));
    expect(listed.map((row) => row.id)).toContain(id);

    expect(await value(other, () => versions.find(other, id))).toBeNull();
    expect(await value(other, () => versions.inForceAt(other, start))).toBeNull();
    for (const rows of [
      await value(other, () => versions.list(other, 200)),
      await value(other, () => versions.scheduled(other)),
    ]) {
      expect(rows.map((row) => row.id)).not.toContain(id);
    }

    await cancel(id, 3);
    expect(await find(id)).toMatchObject({ status: 'cancelled', cancelReason: REASON, version: 4 });
    expect((await inForce(start))?.id).not.toBe(id);
  });

  it('refuses a write at another version of the row, and one of the other Market', async () => {
    const id = await draft(null);
    const stale = 'StaleAggregateError';
    expect(await code_(schedule(id, day('2099-02-01'), 2))).toBe(stale);
    expect(await code_(cancel(id, 1))).toBe(stale);
    expect(
      await code_(value(other, () => versions.removeDraft(other, { id, expectedVersion: 1 }))),
    ).toBe(stale);
    await value(market, () => versions.removeDraft(market, { id, expectedVersion: 1 }));
    expect(await find(id)).toBeNull();
    expect(await value(market, () => versions.countDrafts(market))).toBeGreaterThanOrEqual(0);
  });

  it('gives a start to one uncancelled version only, and free again once cancelled', async () => {
    const start = day('2099-03-01');
    const [a, b] = [await draft(start), await draft(start)];
    await schedule(a, start);
    // The admin looks again, as after any other change made meanwhile.
    expect(await code_(schedule(b, start))).toBe('StaleAggregateError');
    await cancel(a);
    await schedule(b, start);
    await cancel(b);
  });

  it('changes nothing in a scheduled or cancelled version, the owner of the table included', async () => {
    const start = day('2099-04-01');
    const id = await draft(start);
    await schedule(id, start);
    const run = (client: Client, change: string) =>
      code_(client.query(`UPDATE tax.tax_strategies SET ${change} WHERE id = $1`, [id]));
    for (const client of [sql, owner]) {
      expect(await run(client, `delivery_rate_bps = 0, version = version + 1`)).toBe(REFUSED);
      expect(
        await run(client, `starts_at = starts_at + interval '1 day', version = version + 1`),
      ).toBe(REFUSED);
      expect(await run(client, `active = true`)).toBe(REFUSED);
      expect(await run(client, `status = 'draft', version = version + 1`)).toBe(REFUSED);
      expect(await code_(client.query(`DELETE FROM tax.tax_strategies WHERE id = $1`, [id]))).toBe(
        REFUSED,
      );
    }
    expect(await code_(owner.query('TRUNCATE tax.tax_strategies'))).toBe(REFUSED);
    // Cancelling changes nothing else, and only once.
    const cancelled = `status = 'cancelled', cancelled_at = now(), cancelled_by = updated_by, cancel_reason = 'Agreed with them.'`;
    expect(await run(sql, `${cancelled}, version = version + 1, name = 'x'`)).toBe(REFUSED);
    expect(await run(sql, cancelled)).toBe(REFUSED);
    await cancel(id);
    expect(await run(sql, `cancel_reason = 'Another reason.', version = version + 1`)).toBe(
      REFUSED,
    );
  });

  it('holds the start against the clock of the database', async () => {
    const past = day('2020-01-01');
    const id = await draft(past);
    expect(await code_(schedule(id, past))).not.toBe('allowed');
    // A dated draft is scheduled at its own start and at no other.
    const dated = await draft(day('2099-05-01'));
    expect(await code_(schedule(dated, day('2099-05-02')))).not.toBe('allowed');
    // "Now" goes through; from then on nobody cancels it. Rolled back: it would be in force.
    await sql.query('BEGIN');
    try {
      await sql.query(
        `INSERT INTO tax.tax_strategies (id, market_id, tenant_id, name, status, category_rates_bps,
           delivery_rate_bps, commission_rate_bps, default_rate_bps, starts_now, active, created_at, updated_at, updated_by)
         VALUES ($1, $2, $3, 'Now', 'draft', '{}', 0, 0, 0, true, false, now(), now(), $4)`,
        [ids.next(), market.marketId, market.tenantId, by],
      );
      const { rows } = await sql.query<{ id: string }>(
        `UPDATE tax.tax_strategies SET status = 'scheduled', starts_at = now(), scheduled_at = now(),
           scheduled_by = updated_by, schedule_reason = 'Agreed with them.', version = version + 1
         WHERE name = 'Now' AND status = 'draft' AND market_id = $1 RETURNING id`,
        [market.marketId],
      );
      expect(rows).toHaveLength(1);
      expect(
        await code_(
          sql.query(
            `UPDATE tax.tax_strategies SET status = 'cancelled', cancelled_at = starts_at - interval '1 hour',
               cancelled_by = updated_by, cancel_reason = 'Agreed with them.', version = version + 1
             WHERE id = $1`,
            [rows[0]!.id],
          ),
        ),
      ).toBe(REFUSED);
    } finally {
      await sql.query('ROLLBACK');
    }
  });

  it('refuses a bad value, and a row that does not begin as a draft', async () => {
    const insert = (columns: Record<string, unknown>) => {
      const row = {
        id: ids.next(),
        market_id: market.marketId,
        tenant_id: market.tenantId,
        name: 'x',
        status: 'draft',
        category_rates_bps: '{}',
        delivery_rate_bps: 0,
        commission_rate_bps: 0,
        default_rate_bps: 0,
        starts_now: true,
        active: false,
        created_at: new Date(),
        updated_at: new Date(),
        updated_by: by,
        ...columns,
      };
      const names = Object.keys(row);
      return code_(
        sql.query(
          `INSERT INTO tax.tax_strategies (${names.join(', ')}) VALUES (${names.map((_n, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        ),
      );
    };
    for (const bad of [
      { name: '' },
      { name: 'x'.repeat(81) },
      { market_id: 'bad mkt' },
      { category_rates_bps: '[]' },
      { category_rates_bps: 'null' },
      ...['"x"', 'null', '-1', '5001', '0.5', '{}'].map((rate) => ({
        category_rates_bps: `{"a": 0, "b": ${rate}}`,
      })),
      { category_rates_bps: null },
      { delivery_rate_bps: 5001 },
      { commission_rate_bps: -1 },
      { default_rate_bps: null },
      { starts_now: false },
      { starts_at: new Date() },
      { schedule_reason: REASON },
      { cancel_reason: REASON },
    ]) {
      expect([bad, await insert(bad)]).toEqual([bad, CHECK]);
    }
    expect(await insert({ status: 'scheduled' })).toBe(REFUSED);
    expect(await insert({ status: 'retired' })).toBe(REFUSED);
    expect(await insert({ active: true })).toBe(REFUSED);
    const id = ids.next();
    expect(await insert({ id })).toBe('allowed');
    await sql.query('DELETE FROM tax.tax_strategies WHERE id = $1', [id]);
  });

  it('decides nothing in the last minute before a start, and puts "now" at now', async () => {
    const tried = async (startsNow: boolean, startsAt: string, cancelling = false) => {
      const made = ids.next();
      await sql.query('BEGIN');
      try {
        await sql.query(
          `INSERT INTO tax.tax_strategies (id, market_id, tenant_id, name, status, category_rates_bps,
             delivery_rate_bps, commission_rate_bps, default_rate_bps, starts_now, starts_at, active, created_at, updated_at, updated_by)
           VALUES ($1, $2, $3, 'Near', 'draft', '{}', 0, 0, 0, $5, ${startsNow ? 'NULL' : startsAt}, false, now(), now(), $4)`,
          [made, market.marketId, market.tenantId, by, startsNow],
        );
        const result = await code_(
          sql.query(
            `UPDATE tax.tax_strategies SET status = 'scheduled', starts_at = ${startsNow ? startsAt : 'starts_at'},
               scheduled_at = now(), scheduled_by = updated_by, schedule_reason = 'Agreed with them.',
               version = version + 1 WHERE id = $1`,
            [made],
          ),
        );
        if (!cancelling || result !== 'allowed') return result;
        return await code_(
          sql.query(
            `UPDATE tax.tax_strategies SET status = 'cancelled', cancelled_at = now(), cancelled_by = updated_by,
               cancel_reason = 'Agreed with them.', version = version + 1 WHERE id = $1`,
            [made],
          ),
        );
      } finally {
        await sql.query('ROLLBACK');
      }
    };
    expect(await tried(false, `now() + interval '30 seconds'`)).toBe(REFUSED);
    expect(await tried(false, `now() + interval '5 minutes'`)).toBe('allowed');
    expect(await tried(false, `now() + interval '5 minutes'`, true)).toBe('allowed');
    // A node whose clock runs ahead: "now" is half a minute away, and is not cancelled any more.
    expect(await tried(true, `now() + interval '30 seconds'`, true)).toBe(REFUSED);
    expect(await tried(true, `now() + interval '10 minutes'`)).toBe(REFUSED);
    expect(await tried(true, `now() - interval '10 minutes'`)).toBe(REFUSED);
    // Never before the moment it was scheduled.
    expect(await tried(true, `now() - interval '1 minute'`)).toBe(CHECK);
  });

  it('lets one writer of a Market in at a time, and does not hold up the other Market', async () => {
    const steps: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const taken = new Promise<void>((resolve) => (locked = resolve));
    const first = value(market, async () => {
      await versions.lock(market, NOW);
      locked();
      await held;
      steps.push('first');
    });
    await taken;
    const second = value(market, async () => {
      await versions.lock(market, NOW);
      steps.push('second');
    });
    await value(other, () => versions.lock(other, NOW));
    steps.push('other Market');
    release();
    await Promise.all([first, second]);
    expect(steps).toEqual(['other Market', 'first', 'second']);
  });
});
