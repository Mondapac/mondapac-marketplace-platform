import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ok, Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { auditBackupRuns } from '../../src/modules/security/application/backup-report-flow';
import { SECURITY_AUDIT_ACTIONS } from '../../src/modules/security/domain/audit';
import type { BackupRunFilter } from '../../src/modules/security/domain/backup-run';
import { PrismaBackupReportRepository } from '../../src/modules/security/infrastructure/prisma-backup-report.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { Client } from 'pg';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ids as platformIds } from './outbox-support';
import { ownerTestDatabaseUrl } from './test-database';

// The log and the state of the backups on PostgreSQL. The rows are written as the backup container writes
// them, by the owner of the database; the platform's own login may only read, and mark a run as audited.

/** Ids as the container makes them, by its own function. */
function containerIds(count: number): string[] {
  const made = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { randomBytes } from 'node:crypto';
       import { runId } from './scripts/backup/plan.mjs';
       for (let n = 0; n < ${count}; n += 1) console.log(runId(Date.now() + n, randomBytes(10)));`,
    ],
    { cwd: path.resolve(__dirname, '../../../..'), encoding: 'utf8' },
  );
  return made.stdout.trim().split('\n');
}

describe.each(TEST_MARKETS)('the report of the backups in market %s (database)', (code) => {
  const market = marketOf(code);
  // Each run of this spec has a month of its own; the tables have no Market.
  const T0 = Temporal.Instant.from(`${2001 + TEST_MARKETS.indexOf(code)}-05-01T00:00:00Z`);
  const ALL: BackupRunFilter = {
    view: 'all',
    outcome: null,
    asked: null,
    from: T0,
    to: T0.add({ hours: 24 * 30 }),
  };
  const ids = containerIds(4) as [string, string, string, string];
  const [nightly, asked, failed, restored] = ids;
  const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
  let db: Persistence;
  let repository: PrismaBackupReportRepository;
  const inUnit = async <T>(work: () => Promise<T>, at = market): Promise<T> => {
    const done = await db.unitOfWork.run<T, never>(at, async () => ok(await work()));
    if (!done.ok) throw new Error('the unit failed');
    return done.value;
  };

  beforeAll(async () => {
    await owner.connect();
    db = createPersistence();
    repository = new PrismaBackupReportRepository(db.service);
    const row = (id: string, day: number, rest: string) =>
      `('${id}', '20270101T000000Z-0a1b2c3d', '${T0.add({ hours: 24 * day }).toString()}',
        '${T0.add({ hours: 24 * day, minutes: 1 }).toString()}', ${rest})`;
    await owner.query(`insert into security.backup_runs
      (id, database_name, started_at, finished_at, kind, outcome, asked, bytes, failed_step) values
      ${row(nightly, 1, "'backup', 'done', false, 5000000000, null")},
      ${row(asked, 2, "'backup', 'done', true, 10, null")},
      ${row(failed, 3, "'drill', 'failed', false, null, 'replay'")},
      ${row(restored, 4, "'restore', 'done', true, 20, null")}`);
  });
  afterAll(async () => {
    await owner.query('delete from security.backup_runs where id = any($1)', [ids]);
    await owner.end();
    await db.close();
  });

  const listed = (filter: Partial<BackupRunFilter>) =>
    inUnit(async () => {
      const wanted = { ...ALL, ...filter };
      const rows = await repository.list(
        market,
        wanted,
        { key: 'started', direction: 'asc' },
        0,
        10,
      );
      expect(await repository.count(market, wanted)).toBe(rows.length);
      return rows.map((run) => run.id);
    });

  it('filters', async () => {
    expect(await listed({})).toEqual(ids);
    expect(await listed({ view: 'backup' })).toEqual([nightly, asked]);
    expect(await listed({ view: 'failed' })).toEqual([failed]);
    expect(await listed({ view: 'drill', outcome: 'done' })).toEqual([]);
    expect(await listed({ asked: true })).toEqual([asked, restored]);
    expect(await listed({ from: T0.add({ hours: 24 * 3 }) })).toEqual([failed, restored]);
    expect(await listed({ to: T0.add({ hours: 24 * 3 }) })).toEqual([nightly, asked]);
  });

  it('sorts by size with the unknown ones last, and pages', async () => {
    const bySize = (direction: 'asc' | 'desc', offset: number, limit: number) =>
      inUnit(async () =>
        (await repository.list(market, ALL, { key: 'size', direction }, offset, limit)).map(
          (run) => run.bytes,
        ),
      );
    expect(await bySize('desc', 0, 10)).toEqual([5_000_000_000, 20, 10, null]);
    expect(await bySize('asc', 0, 10)).toEqual([10, 20, 5_000_000_000, null]);
    expect(await bySize('asc', 1, 2)).toEqual([20, 5_000_000_000]);
  });

  it('marks a run as audited once in each Market, and never asks for a nightly success', async () => {
    const waiting = (at = market) =>
      inUnit(
        async () =>
          (await repository.unaudited(at, 1000))
            .map((run) => run.id)
            .filter((id) => ids.includes(id)),
        at,
      );
    expect(await waiting()).toEqual([asked, failed, restored]);
    expect(await inUnit(() => repository.markAudited(market, failed))).toBe(true);
    expect(await inUnit(() => repository.markAudited(market, failed))).toBe(false);
    expect(await waiting()).toEqual([asked, restored]);
    expect(await waiting(marketOf(otherMarketOf(code)))).toEqual([asked, failed, restored]);
  });

  it('puts them into the audit log with the real writer, by the ids of the container', async () => {
    const catalogue = new AuditActionCatalogue();
    catalogue.register('security', SECURITY_AUDIT_ACTIONS);
    catalogue.seal();
    const clock = new FixedClock(Temporal.Instant.from('2027-01-11T10:00:00Z'));
    const audit = PersistenceModule.auditWriterFor('security').useFactory(
      catalogue,
      platformIds,
      { now: () => Temporal.Now.instant() },
      NO_PERMISSION_KEYS,
    ) as AuditWriter;
    const answer = await auditBackupRuns(
      {
        unitOfWork: db.unitOfWork,
        backups: repository,
        audit,
        sheetWriter: new ExceljsSheetWriter(),
        clock,
      },
      testCallContext(market, 'system'),
    );
    expect(answer).toMatchObject(ok({ refused: [] }));
    const { rows } = await owner.query<{ action: string; target_id: string }>(
      'select action, target_id from platform.audit_log where market_id = $1 and target_id = any($2)',
      [code, ids],
    );
    expect(rows.map((row) => [row.target_id, row.action]).sort()).toEqual(
      [
        [asked, 'security.backup.made-on-request'],
        [restored, 'security.backup.restored'],
      ].sort(),
    );
  });

  it('refuses an id the audit log would not take', async () => {
    await expect(
      owner.query(`insert into security.backup_runs
        (id, database_name, started_at, finished_at, kind, outcome, asked) values
        ('7f1e8c0a-9b1d-4c3e-8a55-0d6d2b6f1a11', 'x', now(), now(), 'backup', 'done', false)`),
    ).rejects.toThrow('backup_runs_id_check');
  });

  it('reads the state, and none before the backups were ever on', async () => {
    const state = () => inUnit(() => repository.state(market));
    await owner.query('delete from security.backup_status');
    expect(await state()).toBeNull();
    await owner.query(`insert into security.backup_status
      (id, database_name, reported_at, problems, running_kind, running_since) values
      (1, 'x', '2027-01-11T10:00:00Z', array['changes-missing'], 'backup', '2027-01-11T09:59:00Z')`);
    expect(await state()).toEqual({
      databaseName: 'x',
      reportedAt: Temporal.Instant.from('2027-01-11T10:00:00Z'),
      problems: ['changes-missing'],
      running: { kind: 'backup', since: Temporal.Instant.from('2027-01-11T09:59:00Z') },
      lastBackupAt: null,
      lastDrillAt: null,
    });
    await owner.query('delete from security.backup_status');
  });
});
