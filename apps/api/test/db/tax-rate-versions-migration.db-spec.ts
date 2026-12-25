import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaRateVersionRepository } from '../../src/modules/tax/infrastructure/prisma-rate-version.repository';
import { applyMigrationsBefore, migrationSql, statementsOf } from './migration-support';
import { createPersistence, marketOf } from './persistence-support';
import { migrationDatabaseUrl } from './test-database';

// The migration of the tax strategies to rate versions, on strategies that exist already (ADR-0073
// decision 1.8): the active one is taken over with the rates it gives today, the others are retired,
// and its down brings them back. In a database of its own, after every earlier migration.

const MIGRATION = '20261225187000_tax_rate_versions';
const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');

describe('tax rate versions migration (database integration)', () => {
  const name = `taxversions_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const ownerUrl = new URL(migrationDatabaseUrl());
  ownerUrl.pathname = `/${name}`;
  const [activeFlat, activeTable, idle, damaged, high] = [1, 2, 3, 4, 5].map(() =>
    randomUUID(),
  ) as [string, string, string, string, string];
  let admin: Client;
  let owner: Client;

  const strategy = (id: string, market: string, kind: string, config: string, active: boolean) =>
    owner.query(
      `INSERT INTO tax.tax_strategies (id, market_id, tenant_id, name, kind, config, active, created_at, updated_at, updated_by)
       VALUES ($1, $2, 'default', 'Strategy', $3, $4::jsonb, $5, '2026-11-01Z', '2026-11-02Z', $6)`,
      [id, market, kind, config, active, randomUUID()],
    );
  // One statement at a time, as `prisma migrate deploy` sends them.
  const run = async (file?: 'down.sql') => {
    try {
      for (const statement of statementsOf(migrationSql(MIGRATION, file))) {
        await owner.query(statement);
      }
    } catch (error) {
      await owner.query('ROLLBACK');
      throw error;
    }
  };
  const up = () => run();
  const down = () => run('down.sql');
  const read = async () => {
    const db = createPersistence({ databaseUrl: ownerUrl.toString() });
    try {
      const versions = new PrismaRateVersionRepository(db.service);
      const byMarket = new Map<string, Awaited<ReturnType<typeof versions.list>>>();
      for (const code of ['AU', 'ZZ']) {
        const market = marketOf(code);
        const rows = await db.unitOfWork.run(market, async () =>
          ok(await versions.list(market, 9)),
        );
        const inForce = await db.unitOfWork.run(market, async () =>
          ok(await versions.inForceAt(market, NOW)),
        );
        if (!rows.ok || !inForce.ok) throw new Error('read failed');
        byMarket.set(code, rows.value);
        byMarket.set(`${code} in force`, inForce.value === null ? [] : [inForce.value]);
      }
      return byMarket;
    } finally {
      await db.close();
    }
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    owner = new Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    await applyMigrationsBefore(owner, MIGRATION);
    await strategy(activeFlat, 'AU', 'flat-rate', '{"rateBps": 1000}', true);
    await strategy(
      activeTable,
      'ZZ',
      'by-category',
      '{"defaultRateBps": 1500, "categoryRatesBps": {"zz_reduced": 500}}',
      true,
    );
    await strategy(idle, 'AU', 'flat-rate', '{"rateBps": 0}', false);
    await strategy(damaged, 'AU', 'flat-rate', '{"rateBps": "x"}', false);
    await strategy(high, 'AU', 'flat-rate', '{"rateBps": 6000}', false);
  }, 120_000);

  afterAll(async () => {
    await (owner as Client | undefined)?.end();
    await (admin as Client | undefined)?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await (admin as Client | undefined)?.end();
  });

  it('stops when the active strategy holds a damaged rate, and changes nothing', async () => {
    const columns = async () => {
      const { rows } = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'tax'`,
      );
      return rows[0]!.n;
    };
    const before = await columns();
    await owner.query(`UPDATE tax.tax_strategies SET active = false WHERE id = $1`, [activeFlat]);
    await owner.query(`UPDATE tax.tax_strategies SET active = true WHERE id = $1`, [damaged]);
    for (const [kind, config] of [
      ['flat-rate', '{"rateBps": "x"}'],
      ['flat-rate', '{"rateBps": 5001}'],
      ['by-category', '{"defaultRateBps": 0, "categoryRatesBps": {"a": "x"}}'],
      ['by-category', '{"defaultRateBps": 0, "categoryRatesBps": {"a": -1}}'],
      ['by-category', '{"defaultRateBps": 0}'],
    ]) {
      await owner.query(`UPDATE tax.tax_strategies SET kind = $2, config = $3 WHERE id = $1`, [
        damaged,
        kind,
        config,
      ]);
      await expect(up()).rejects.toMatchObject({ code: '23514' });
      expect(await columns()).toBe(before);
    }
    await owner.query(
      `UPDATE tax.tax_strategies SET kind = 'flat-rate', config = '{"rateBps": "x"}' WHERE id = $1`,
      [damaged],
    );
    await owner.query(`UPDATE tax.tax_strategies SET active = false WHERE id = $1`, [damaged]);
    await owner.query(`UPDATE tax.tax_strategies SET active = true WHERE id = $1`, [activeFlat]);
  });

  it('takes the active strategy over with the rates it gives, and retires the others', async () => {
    await up();
    const rows = await read();
    expect(rows.get('AU in force')).toMatchObject([
      {
        id: activeFlat,
        status: 'scheduled',
        startsAt: null,
        scheduledAt: null,
        unnamedCategoryRateBps: 1000,
        rates: {
          categoryRatesBps: {},
          deliveryRateBps: 1000,
          commissionRateBps: 1000,
          defaultRateBps: 1000,
        },
      },
    ]);
    // A category the old table did not name was charged the default rate, and still is.
    expect(rows.get('ZZ in force')).toMatchObject([
      {
        id: activeTable,
        unnamedCategoryRateBps: 1500,
        rates: { categoryRatesBps: { zz_reduced: 500 }, deliveryRateBps: 1500 },
      },
    ]);
    const others = rows.get('AU')!.filter((row) => row.id !== activeFlat);
    expect(others).toHaveLength(3);
    expect(others.find((row) => row.id === idle)).toMatchObject({
      status: 'retired',
      rates: { defaultRateBps: 0 },
    });
    // Damaged and never used again: kept as it is, with no rates.
    for (const kept of [damaged, high]) {
      expect(others.find((row) => row.id === kept)).toMatchObject({
        status: 'retired',
        rates: null,
      });
    }
  });

  it('refuses every later change of a strategy, so a node of the release before changes nothing', async () => {
    for (const change of [
      `UPDATE tax.tax_strategies SET active = false WHERE id = '${activeFlat}'`,
      `UPDATE tax.tax_strategies SET active = true WHERE id = '${idle}'`,
      `UPDATE tax.tax_strategies SET config = '{"rateBps": 1}' WHERE id = '${idle}'`,
      `DELETE FROM tax.tax_strategies WHERE id = '${idle}'`,
    ]) {
      await expect(owner.query(change)).rejects.toMatchObject({ code: '23001' });
    }
    await expect(
      strategy(randomUUID(), 'AU', 'flat-rate', '{"rateBps": 1}', false),
    ).rejects.toThrow();
  });

  it('goes down to the same strategies, and not once a new version has started', async () => {
    const version = (id: string, startsNow: boolean, startsAt: string | null) =>
      owner.query(
        `INSERT INTO tax.tax_strategies (id, market_id, tenant_id, name, status, category_rates_bps,
           delivery_rate_bps, commission_rate_bps, default_rate_bps, starts_now, starts_at, active, created_at, updated_at, updated_by)
         VALUES ($1, 'AU', 'default', 'Version', 'draft', '{}', 0, 0, 0, $2, $3, false, now(), now(), $4)`,
        [id, startsNow, startsAt, randomUUID()],
      );
    const schedule = (id: string, startsAt: string) =>
      owner.query(
        `UPDATE tax.tax_strategies SET status = 'scheduled', starts_at = ${startsAt}, scheduled_at = now(),
           scheduled_by = updated_by, schedule_reason = 'Agreed with them.', version = version + 1 WHERE id = $1`,
        [id],
      );
    const [later, atOnce] = [randomUUID(), randomUUID()];
    await version(later, false, '2099-01-01Z');
    await schedule(later, 'starts_at');
    await down();
    const { rows } = await owner.query<{ id: string; active: boolean; config: unknown }>(
      `SELECT id, active, config FROM tax.tax_strategies ORDER BY active DESC, market_id, config::text`,
    );
    expect(rows).toHaveLength(5);
    expect(rows.slice(0, 2)).toEqual([
      { id: activeFlat, active: true, config: { rateBps: 1000 } },
      {
        id: activeTable,
        active: true,
        config: { defaultRateBps: 1500, categoryRatesBps: { zz_reduced: 500 } },
      },
    ]);
    await up();
    await version(atOnce, true, null);
    await schedule(atOnce, 'now()');
    await expect(down()).rejects.toThrow('cannot be reversed');
    expect((await read()).get('AU')).toHaveLength(5);
  });
});
