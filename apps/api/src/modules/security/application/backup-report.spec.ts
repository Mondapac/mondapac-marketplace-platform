import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  BACKUP_STEPS,
  type BackupReport,
  type BackupRun,
  type BackupRunFilter,
} from '../domain/backup-run';
import {
  auditBackupRuns,
  SECURITY_BACKUP_LISTS,
  type BackupReportDependencies,
} from './backup-report-flow';
import type { BackupReportRepository } from './ports/backup-report.repository';
import { AuditBackupRuns } from './use-cases/audit-backup-runs.use-case';
import { ExportBackupRuns } from './use-cases/export-backup-runs.use-case';
import { QueryBackupRuns } from './use-cases/query-backup-runs.use-case';
import { ViewBackupStatus } from './use-cases/view-backup-status.use-case';

// Audit Logs > Backups in memory: the state, the input of the list and the export, and what goes into the
// audit log. The filters on PostgreSQL are in test/db/security-backup-report.db-spec.ts.

const NOW = Temporal.Instant.from('2027-01-11T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const run = (n: number, more: Partial<BackupRun> = {}): BackupRun => ({
  id: id(n),
  kind: 'backup',
  outcome: 'done',
  asked: false,
  databaseName: '20270101T000000Z-0a1b2c3d',
  startedAt: NOW.subtract({ hours: n }),
  finishedAt: NOW.subtract({ hours: n }).add({ minutes: 2 }),
  backupName: `base_${n}`,
  bytes: 1000 * n,
  lastChangeAt: null,
  failedStep: null,
  ...more,
});
const report = (more: Partial<BackupReport> = {}): BackupReport => ({
  databaseName: '20270101T000000Z-0a1b2c3d',
  reportedAt: NOW.subtract({ minutes: 4 }),
  problems: [],
  running: null,
  lastBackupAt: NOW.subtract({ hours: 8 }),
  lastDrillAt: null,
  ...more,
});

class FakeBackups implements BackupReportRepository {
  report: BackupReport | null = null;
  asked: BackupRunFilter | null = null;
  readonly audited = new Set<string>();
  constructor(readonly runs: BackupRun[] = []) {}
  state = () => Promise.resolve(this.report);
  list: BackupReportRepository['list'] = (_market, filter, _sort, offset, limit) => {
    this.asked = filter;
    return Promise.resolve(this.runs.slice(offset, offset + limit));
  };
  count = () => Promise.resolve(this.runs.length);
  byIds: BackupReportRepository['byIds'] = (_market, ids) =>
    Promise.resolve(this.runs.filter((one) => ids.includes(one.id)));
  unaudited: BackupReportRepository['unaudited'] = ({ marketId }) =>
    Promise.resolve(this.runs.filter((one) => !this.audited.has(`${marketId} ${one.id}`)));
  markAudited: BackupReportRepository['markAudited'] = ({ marketId }, runId) => {
    const first = !this.audited.has(`${marketId} ${runId}`);
    this.audited.add(`${marketId} ${runId}`);
    return Promise.resolve(first);
  };
}

describe.each([['AU'], ['ZZ']] as const)('the report of the backups in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xa1),
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'backup-report-abcd',
  );
  const gate = (allowed: boolean) =>
    createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> =>
        Promise.resolve(allowed ? { allowed } : { allowed, denial: { code: 'access.denied' } }),
    });
  let backups: FakeBackups;
  let written: AuditEntry[];
  let deps: BackupReportDependencies;
  const setUp = (runs: BackupRun[] = []) => {
    backups = new FakeBackups(runs);
    written = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      backups,
      audit: {
        record: (_context, entry) => {
          written.push(entry);
          return Promise.resolve();
        },
      },
      sheetWriter: new ExceljsSheetWriter(),
      clock: new FixedClock(NOW),
    };
  };
  beforeEach(() => setUp());

  it.each([
    ['off', null],
    ['well', report()],
    ['problem', report({ problems: ['changes-not-sent'] })],
    // An old report says nothing about now, not even that all is well.
    ['silent', report({ reportedAt: NOW.subtract({ minutes: 17 }) })],
  ] as const)('is %s', async (state, stored) => {
    backups.report = stored;
    const answer = await new ViewBackupStatus(gate(true), deps).execute(admin, {});
    expect(answer).toMatchObject(ok({ state, problems: stored?.problems ?? [] }));
  });

  it('shows nothing without the key, and lets no person start the audit job', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await new ViewBackupStatus(gate(false), deps).execute(admin, {})).toMatchObject(denied);
    expect(await new QueryBackupRuns(gate(false), deps).execute(admin, {})).toMatchObject(denied);
    expect(await new ExportBackupRuns(gate(false), deps).execute(admin, {})).toMatchObject(denied);
    expect((await new AuditBackupRuns(gate(true), deps).execute(admin, {})).ok).toBe(false);
  });

  it('reads the filters of the list and pages it', async () => {
    setUp([run(1), run(2), run(3)]);
    const list = new QueryBackupRuns(gate(true), deps);
    const answer = await list.execute(admin, {
      view: 'drill',
      outcome: 'failed',
      startedBy: 'person',
      from: '2027-01-01T00:00:00Z',
      paging: 'prev-next',
      page: 1,
      pageSize: 2,
    });
    expect(answer).toMatchObject(ok({ hasNext: true, total: null, items: [{ id: id(1) }, {}] }));
    expect(backups.asked).toMatchObject({
      view: 'drill',
      outcome: 'failed',
      asked: true,
      to: null,
    });
  });

  it.each([
    ['view', 'nightly'],
    ['outcome', 'ok'],
    ['startedBy', 'me'],
    ['from', 'yesterday'],
    ['sort', 'name'],
    ['colour', 'red'],
  ])('refuses %s=%s, in the list and in the export', async (path, value) => {
    const refused = { ok: false, error: { code: 'validation.failed', fields: [{ path }] } };
    const input = { [path]: value };
    expect(await new QueryBackupRuns(gate(true), deps).execute(admin, input)).toMatchObject(
      refused,
    );
    expect(await new ExportBackupRuns(gate(true), deps).execute(admin, input)).toMatchObject(
      refused,
    );
  });

  it('writes the ticked rows into a file in their order, and refuses an unknown one', async () => {
    setUp([run(1), run(2, { outcome: 'failed', failedStep: 'copy', bytes: null })]);
    const download = new ExportBackupRuns(gate(true), deps);
    const file = await download.execute(admin, { ids: `${id(2)},${id(1)}`, columns: 'size,step' });
    if (!file.ok) throw new Error('refused');
    let text = '';
    for await (const chunk of file.value.chunks) text += typeof chunk === 'string' ? chunk : '';
    expect(text.replace('\uFEFF', '').trim().split(/\r?\n/)).toEqual([
      'Kind,Result,Started (UTC),Size (bytes),Failed while',
      'backup,failed,2027-01-11T08:00:00Z,,copy',
      'backup,done,2027-01-11T09:00:00Z,1000,',
    ]);
    expect(await download.execute(admin, { ids: id(9) })).toMatchObject({
      error: { code: 'security.backup-run-not-found' },
    });
  });

  it('writes each finished run into the audit log once', async () => {
    const lastChangeAt = NOW.subtract({ hours: 9 });
    setUp([
      run(1, { asked: true }),
      run(2, { kind: 'drill' }),
      run(3, { kind: 'drill', outcome: 'failed', failedStep: 'replay' }),
      run(4, { kind: 'restore', asked: true, lastChangeAt }),
    ]);
    expect(await auditBackupRuns(deps, admin)).toEqual(ok({ recorded: 4, refused: [] }));
    expect(await auditBackupRuns(deps, admin)).toEqual(ok({ recorded: 0, refused: [] }));
    expect(written.map(({ action, targetId, after }) => [action, targetId, after])).toEqual([
      ['security.backup.made-on-request', id(1), { startedAt: run(1).startedAt }],
      ['security.backup.test-passed', id(2), { startedAt: run(2).startedAt, asked: false }],
      [
        'security.backup.failed',
        id(3),
        { kind: 'drill', step: 'replay', startedAt: run(3).startedAt, asked: false },
      ],
      ['security.backup.restored', id(4), { startedAt: run(4).startedAt, lastChangeAt }],
    ]);
  });

  it('names a run the audit log refuses, and writes the others', async () => {
    const foreign = '7f1e8c0a-9b1d-4c3e-8a55-0d6d2b6f1a11';
    setUp([run(1, { id: foreign, asked: true }), run(2, { kind: 'drill' })]);
    expect(await auditBackupRuns(deps, admin)).toEqual(ok({ recorded: 1, refused: [foreign] }));
  });
});

it('keeps a saved filter as it was given, and refuses what the list cannot read', () => {
  const [list] = SECURITY_BACKUP_LISTS;
  const payload = {
    v: 1,
    view: 'failed',
    filters: { started: 'last-7-days', startedBy: 'person' },
    sort: 'started',
    direction: 'desc',
  };
  expect(list?.parsePayload(payload)).toMatchObject(ok(payload));
  expect(list?.parsePayload({ ...payload, filters: { started: 'soon' } })).toMatchObject({
    error: { code: 'validation.failed', fields: [{ path: 'payload.filters.started' }] },
  });
});

it('knows every step the backup container can name', () => {
  const container = readFileSync(
    path.resolve(__dirname, '../../../../../../scripts/backup/backup.mjs'),
    'utf8',
  );
  const named = [...container.matchAll(/\bstep = '([a-z-]+)'/g)].map(([, step]) => step);
  expect([...new Set(named)].sort()).toEqual([...BACKUP_STEPS].sort());
});
