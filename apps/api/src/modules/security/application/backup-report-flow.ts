import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { AuditWriteRefusedError, type AuditWriter } from '../../../platform/audit/audit-writer';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  listPage,
  listQueryInvalid,
  MAX_PAGED_ROWS,
  pageWindow,
  parseInstantRange,
  parseListQuery,
  type ListPage,
  type ListQueryFailure,
} from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { canonicalQuery, savedListPayloadParser, type ListDefinition } from '../../lists';
import {
  SECURITY_BACKUPS_SAVED_FILTER_SHARE,
  SECURITY_BACKUPS_VIEW,
} from '../contracts/permissions';
import {
  BackupMadeOnRequest,
  BackupRunFailed,
  BackupTestPassed,
  DatabaseRestored,
} from '../domain/audit';
import {
  BACKUP_EXPORT_COLUMNS,
  BACKUP_OUTCOMES,
  BACKUP_SORTS,
  BACKUP_STARTED_BY,
  BACKUP_VIEWS,
  backupState,
  type BackupExportColumn,
  type BackupReport,
  type BackupRun,
  type BackupRunFilter,
  type BackupState,
} from '../domain/backup-run';
import type { BackupReportRepository } from './ports/backup-report.repository';

// The page Audit Logs > Backups: how the automatic backups stand, the log of their runs as a super list
// with its export, and what of it goes into the audit log. It only reads what the backup container wrote.

export interface BackupReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly backups: BackupReportRepository;
  readonly audit: AuditWriter;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

export type BackupListInput = Readonly<Record<string, unknown>>;

export type BackupListFailure =
  | ListQueryFailure
  | { readonly code: 'security.backup-run-not-found' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

export type BackupStatusView = { readonly state: BackupState } & Omit<
  BackupReport,
  'databaseName' | 'reportedAt'
> & { readonly databaseName: string | null; readonly reportedAt: Temporal.Instant | null };

export async function viewBackupStatus(
  deps: BackupReportDependencies,
  { market }: CallContext,
): Promise<Result<BackupStatusView, never>> {
  const read = await deps.unitOfWork.run<BackupReport | null, never>(
    market,
    async () => ok(await deps.backups.state(market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const report = read.value;
  return ok({
    state: backupState(report, deps.clock.now()),
    databaseName: report?.databaseName ?? null,
    reportedAt: report?.reportedAt ?? null,
    problems: report?.problems ?? [],
    running: report?.running ?? null,
    lastBackupAt: report?.lastBackupAt ?? null,
    lastDrillAt: report?.lastDrillAt ?? null,
  });
}

// --- The list

const SELECTOR_KEYS = ['view', 'outcome', 'startedBy', 'from', 'to'] as const;
const SORT_KEYS = ['sort', 'direction'] as const;
const LIST_KEYS: readonly string[] = [...SELECTOR_KEYS, ...SORT_KEYS, 'page', 'pageSize', 'paging'];
const EXPORT_KEYS: readonly string[] = [...SELECTOR_KEYS, ...SORT_KEYS, 'format', 'columns', 'ids'];
const EXPORT_MAX_IDS = 200;

const SPEC = {
  sorts: BACKUP_SORTS,
  defaultSort: 'started',
  defaultDirection: () => 'desc' as const,
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_PAGED_ROWS,
} as const;

/** One of `values`, null when it is left out, undefined when it is something else. */
function choice<T extends string>(value: unknown, values: readonly T[]): T | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  return values.find((known) => known === value);
}

function selectorOf(record: BackupListInput): Result<BackupRunFilter, ListQueryFailure> {
  const view = choice(record['view'], BACKUP_VIEWS);
  if (view === undefined) return listQueryInvalid('view', 'value');
  const outcome = choice(record['outcome'], BACKUP_OUTCOMES);
  if (outcome === undefined) return listQueryInvalid('outcome', 'value');
  const startedBy = choice(record['startedBy'], BACKUP_STARTED_BY);
  if (startedBy === undefined) return listQueryInvalid('startedBy', 'value');
  const range = parseInstantRange(record, '');
  if (!range.ok) return range;
  return ok({
    view: view ?? 'all',
    outcome,
    asked: startedBy === null ? null : startedBy === 'person',
    ...range.value,
  });
}

const strayKey = (record: BackupListInput, known: readonly string[]) =>
  Object.keys(record).find((key) => !known.includes(key));

export async function listBackupRuns(
  deps: BackupReportDependencies,
  { market }: CallContext,
  input: BackupListInput,
): Promise<Result<ListPage<BackupRun>, BackupListFailure>> {
  const stray = strayKey(input, LIST_KEYS);
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const query = parseListQuery(input, SPEC);
  if (!query.ok) return query;
  const selector = selectorOf(input);
  if (!selector.ok) return selector;
  const { offset, limit } = pageWindow(query.value);
  if (offset >= MAX_PAGED_ROWS) return listQueryInvalid('page', 'range');
  const sort = { key: query.value.sort, direction: query.value.direction };
  return deps.unitOfWork.run<ListPage<BackupRun>, BackupListFailure>(
    market,
    async () => {
      const rows = await deps.backups.list(market, selector.value, sort, offset, limit);
      const total =
        query.value.paging === 'pages' ? await deps.backups.count(market, selector.value) : null;
      return ok(listPage(rows, query.value, total));
    },
    { readOnly: true },
  );
}

// --- The export

const HEADERS: Readonly<Record<BackupExportColumn, string>> = {
  finished: 'Finished (UTC)',
  size: 'Size (bytes)',
  'last-change': 'Last change in it (UTC)',
  'started-by': 'Started by',
  backup: 'Backup',
  database: 'Database',
  step: 'Failed while',
};

const CELLS: Readonly<Record<BackupExportColumn, (run: BackupRun) => ExportCell>> = {
  finished: (run) => run.finishedAt.toString(),
  size: (run) => run.bytes ?? '',
  'last-change': (run) => run.lastChangeAt?.toString() ?? '',
  'started-by': (run) => (run.asked ? 'person' : 'schedule'),
  backup: (run) => run.backupName ?? '',
  database: (run) => run.databaseName,
  step: (run) => run.failedStep ?? '',
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The rows the export asks for: the ticked ones in their order, or all that the filter matches. */
async function exportedRuns(
  deps: BackupReportDependencies,
  { market }: CallContext,
  input: BackupListInput,
): Promise<Result<readonly BackupRun[], BackupListFailure>> {
  if (input['ids'] !== undefined) {
    if (typeof input['ids'] !== 'string') return listQueryInvalid('ids', 'type');
    const ids = parseExportIds(input['ids'], EXPORT_MAX_IDS, (part) => {
      const id = part.trim().toLowerCase();
      return UUID.test(id) ? id : null;
    });
    if (!ids.ok) return ids;
    return deps.unitOfWork.run<readonly BackupRun[], BackupListFailure>(
      market,
      async () => {
        const found = new Map(
          (await deps.backups.byIds(market, ids.value)).map((run) => [run.id, run]),
        );
        const runs = ids.value.flatMap((id) => found.get(id) ?? []);
        return runs.length === ids.value.length
          ? ok(runs)
          : err({ code: 'security.backup-run-not-found' });
      },
      { readOnly: true },
    );
  }
  const query = parseListQuery(input, SPEC);
  if (!query.ok) return query;
  const selector = selectorOf(input);
  if (!selector.ok) return selector;
  const sort = { key: query.value.sort, direction: query.value.direction };
  return deps.unitOfWork.run<readonly BackupRun[], BackupListFailure>(
    market,
    async () => {
      const total = await deps.backups.count(market, selector.value);
      const size = checkExportSize(Math.min(total, LIST_EXPORT_MAX_ROWS + 1), total);
      if (!size.ok) return size;
      return ok(await deps.backups.list(market, selector.value, sort, 0, LIST_EXPORT_MAX_ROWS));
    },
    { readOnly: true },
  );
}

export async function exportBackupRuns(
  deps: BackupReportDependencies,
  context: CallContext,
  input: BackupListInput,
): Promise<Result<ExportFile, BackupListFailure>> {
  const stray = strayKey(input, EXPORT_KEYS);
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const format = parseExportFormat(input['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(input['columns'], BACKUP_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const runs = await exportedRuns(deps, context, input);
  if (!runs.ok) return runs;
  const header = ['Kind', 'Result', 'Started (UTC)', ...columns.value.map((id) => HEADERS[id])];
  const lines = runs.value.map((run) => [
    run.kind,
    run.outcome,
    run.startedAt.toString(),
    ...columns.value.map((id) => CELLS[id](run)),
  ]);
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'backups',
      sheetName: 'Backups',
      day: deps.clock.now().toString().slice(0, 10),
      groups: oneGroup([header, ...lines]),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

// The rows are all here already; the export reads them as an async sequence.
async function* oneGroup(rows: readonly (readonly ExportCell[])[]) {
  yield await Promise.resolve(rows);
}

// --- The audit log

const AUDIT_BATCH = 100;

export interface AuditedBackupRuns {
  readonly recorded: number;
  /** Ids of runs the audit log does not take: the backup container wrote something it should not. */
  readonly refused: readonly string[];
}

/**
 * Writes the finished runs into this Market's audit log, once each: failures, restores, tests, and the
 * backups a person asked for. The first worker that marks a run writes its row, in the same unit. A run
 * the audit log refuses is named in the answer and holds up no other run.
 */
export async function auditBackupRuns(
  deps: BackupReportDependencies,
  context: CallContext,
): Promise<Result<AuditedBackupRuns, never>> {
  const { market } = context;
  const waiting = await deps.unitOfWork.run<readonly BackupRun[], never>(
    market,
    async () => ok(await deps.backups.unaudited(market, AUDIT_BATCH)),
    { readOnly: true },
  );
  if (!waiting.ok) return waiting;
  let recorded = 0;
  const refused: string[] = [];
  for (const run of waiting.value) {
    try {
      const written = await deps.unitOfWork.run<boolean, never>(market, async () => {
        if (!(await deps.backups.markAudited(market, run.id))) return ok(false);
        await deps.audit.record(context, entryOf(run));
        return ok(true);
      });
      if (written.ok && written.value) recorded += 1;
    } catch (error) {
      if (!(error instanceof AuditWriteRefusedError)) throw error;
      refused.push(run.id);
    }
  }
  return ok({ recorded, refused });
}

function entryOf(run: BackupRun) {
  const { startedAt, asked, kind, failedStep, lastChangeAt } = run;
  const parsed = parseId<'BackupRun'>(run.id);
  if (!parsed.ok) throw new AuditWriteRefusedError('target-id-invalid');
  const id = parsed.value;
  if (failedStep !== null)
    return BackupRunFailed.entry(id, { after: { kind, step: failedStep, startedAt, asked } });
  if (kind === 'restore')
    return DatabaseRestored.entry(id, {
      after: { startedAt, lastChangeAt },
    });
  if (kind === 'drill') return BackupTestPassed.entry(id, { after: { startedAt, asked } });
  return BackupMadeOnRequest.entry(id, { after: { startedAt } });
}

// --- Saved filters

const DATE_PRESETS: readonly string[] = [
  ...['today', 'yesterday', 'last-7-days', 'last-30-days', 'this-month', 'last-month'],
];

export const SECURITY_BACKUP_LISTS: readonly ListDefinition[] = [
  {
    listKey: 'admin.security.backups',
    population: 'admin',
    viewKey: SECURITY_BACKUPS_VIEW.key,
    shareKey: SECURITY_BACKUPS_SAVED_FILTER_SHARE.key,
    parsePayload: savedListPayloadParser({
      views: BACKUP_VIEWS,
      filterKeys: ['outcome', 'startedBy', 'started'],
      sorts: BACKUP_SORTS,
      read({ outcome, startedBy, started }) {
        const fields: { path: string; code: string }[] = [];
        if (choice(outcome, BACKUP_OUTCOMES) === undefined)
          fields.push({ path: 'outcome', code: 'value' });
        if (choice(startedBy, BACKUP_STARTED_BY) === undefined)
          fields.push({ path: 'startedBy', code: 'value' });
        if (choice(started, DATE_PRESETS) === undefined)
          fields.push({ path: 'started', code: 'value' });
        return {
          fields,
          canonical: canonicalQuery({
            outcome: outcome ?? null,
            startedBy: startedBy ?? null,
            started: started ?? null,
          }),
        };
      },
    }),
  },
];
