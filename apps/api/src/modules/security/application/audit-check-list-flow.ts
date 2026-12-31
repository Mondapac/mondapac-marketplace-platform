import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  AuditCheckFilter,
  AuditCheckFindingView,
  AuditCheckRunDetail,
  AuditCheckRunView,
} from '../../../platform/audit/audit-checks';
import type { AuditAnchorState } from '../../../platform/audit/audit-check-store';
import type { StepUpProofConsumer } from '../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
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
import { SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP } from '../contracts/step-up';
import { AUDIT_LOG_TARGET_ID, AuditChecksExported } from '../domain/audit';
import {
  AUDIT_CHECK_COPIES,
  AUDIT_CHECK_EXPORT_COLUMNS,
  AUDIT_CHECK_KINDS,
  AUDIT_CHECK_RESULTS,
  AUDIT_CHECK_SORTS,
  AUDIT_CHECK_STARTED_BY,
  AUDIT_CHECK_VIEWS,
  AUDIT_FINDING_SEVERITIES,
  auditCheckResult,
  deadBefore,
  UNFINISHED_STATES,
  type AuditCheckExportColumn,
  type AuditCheckResult,
} from '../domain/audit-check-list';
import {
  AUDIT_FINDING_TYPES,
  findingCodes,
  findingTypeOf,
} from '../../../platform/audit/audit-finding-policy';
import type { AuditIntegrityDependencies } from './audit-integrity-flow';
import { parseIds, stepUpFailure, type AuditLogExportFailure } from './audit-log-export-flow';
import type { AdminNames } from './ports/admin-names';
import type { SecurityAlertRepository } from './ports/security-alert.repository';
import { adminAccountId } from './respond-flow';

// The checks of the audit log as a super list, one of them with its findings, and the list as a file
// (Audit log upgrade, PR 2.2; docs/design/domain/platform-audit.md 8.1). It reads what the worker
// wrote; nothing here changes a result.

export interface AuditCheckListDependencies extends AuditIntegrityDependencies {
  readonly names: AdminNames;
  readonly alerts: Pick<SecurityAlertRepository, 'idsByEvent'>;
  readonly stepUp: StepUpProofConsumer;
  readonly sheetWriter: SheetWriter;
}

export type AuditCheckListInput = Readonly<Record<string, unknown>>;
export type AuditCheckListFailure = ListQueryFailure;
export type AuditCheckExportFailure =
  AuditLogExportFailure | { readonly code: 'security.audit-check-not-found' };

export type AuditCheckItem = AuditCheckRunView & {
  readonly result: AuditCheckResult;
  /** The admin who asked; null on a scheduled check, and when nobody could name them. */
  readonly requestedByName: string | null;
};

export type AuditCheckFindingItem = Omit<AuditCheckFindingView, 'code' | 'alertEventId'> & {
  readonly type: string;
  /** This check was the first that saw it. */
  readonly foundHere: boolean;
  readonly alertId: string | null;
};

export interface AuditCheckDetail extends AuditCheckItem {
  readonly fromSeq: bigint | null;
  readonly pinnedHead: bigint | null;
  /** The findings open while it ran, the worst first; at most {@link MAX_SHOWN_FINDINGS}. */
  readonly found: readonly AuditCheckFindingItem[];
  readonly foundTotal: number;
}

export const MAX_SHOWN_FINDINGS = 100;

/** The rules of the security centre that open an alert for a finding (domain/rules.ts). */
const FINDING_ALERT_RULES = [
  'audit-chain-tampering',
  'audit-sealing-stopped',
  'audit-record-unusual',
];

export const AUDIT_CHECK_FILTER_KEYS: readonly string[] = [
  ...['view', 'q', 'from', 'to', 'kind', 'result', 'copy', 'finding', 'severity', 'startedBy'],
];
const SORT_KEYS = ['sort', 'direction'] as const;
const LIST_KEYS = [...AUDIT_CHECK_FILTER_KEYS, ...SORT_KEYS, 'page', 'pageSize', 'paging'];
export const AUDIT_CHECK_EXPORT_KEYS: readonly string[] = [
  ...AUDIT_CHECK_FILTER_KEYS,
  ...SORT_KEYS,
  ...['format', 'columns', 'ids'],
];

const SPEC = {
  sorts: AUDIT_CHECK_SORTS,
  defaultSort: 'started',
  defaultDirection: () => 'desc' as const,
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_PAGED_ROWS,
} as const;

const USE_CASE = 'security.export-audit-checks';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** `chain_seq` is a bigint of PostgreSQL. */
const POSITION = /^[1-9][0-9]{0,17}$/;
const logger = new Logger('AuditCheckExport');

/** One of `values`, null when it is left out, undefined when it is something else. */
function choice<T extends string>(value: unknown, values: readonly T[]): T | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  return values.find((known) => known === value);
}

/** What the text in the search box names: a check, a record, or a record number. */
function aboutOf(value: unknown): AuditCheckFilter['about'] | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  if (UUID.test(text)) return { id: text };
  const number = text.replace(/^#/, '').replace(/,/g, '');
  return POSITION.test(number) ? { chainSeq: BigInt(number) } : undefined;
}

/** The filter of the request; `none` when its conditions exclude each other. */
function filterOf(
  input: AuditCheckListInput,
  now: Temporal.Instant,
): Result<AuditCheckFilter | 'none', ListQueryFailure> {
  const view = choice(input['view'], AUDIT_CHECK_VIEWS);
  if (view === undefined) return listQueryInvalid('view', 'value');
  const kind = choice(input['kind'], AUDIT_CHECK_KINDS);
  if (kind === undefined) return listQueryInvalid('kind', 'value');
  const result = choice(input['result'], AUDIT_CHECK_RESULTS);
  if (result === undefined) return listQueryInvalid('result', 'value');
  const copy = choice<AuditAnchorState>(input['copy'], AUDIT_CHECK_COPIES);
  if (copy === undefined) return listQueryInvalid('copy', 'value');
  const finding = choice(input['finding'], AUDIT_FINDING_TYPES);
  if (finding === undefined) return listQueryInvalid('finding', 'value');
  const severity = choice(input['severity'], AUDIT_FINDING_SEVERITIES);
  if (severity === undefined) return listQueryInvalid('severity', 'value');
  const startedBy = choice(input['startedBy'], AUDIT_CHECK_STARTED_BY);
  if (startedBy === undefined) return listQueryInvalid('startedBy', 'value');
  const about = aboutOf(input['q']);
  if (about === undefined) return listQueryInvalid('q', 'format');
  const range = parseInstantRange(input, '');
  if (!range.ok) return range;

  const codes = findingCodes(finding, severity);
  if (
    codes?.length === 0 ||
    (view === 'by-staff' && startedBy === 'schedule') ||
    (view === 'problems' && result !== null && result !== 'problem-found') ||
    (view === 'unfinished' && (result === 'running' || result === 'nothing-found'))
  ) {
    return ok('none');
  }
  const unfinished = view === 'unfinished' || result === 'not-finished';
  return ok({
    ...range.value,
    kind,
    trigger:
      startedBy === 'person' || view === 'by-staff'
        ? 'request'
        : startedBy === 'schedule'
          ? 'schedule'
          : null,
    copy,
    found:
      view === 'problems' || result === 'problem-found' ? true : result === null ? null : false,
    states: unfinished
      ? UNFINISHED_STATES
      : result === 'running'
        ? ['running']
        : result === 'nothing-found'
          ? ['complete']
          : null,
    deadBefore: deadBefore(now),
    codes,
    about,
  });
}

const tooWide = () => listQueryInvalid('from', 'too-wide');

const itemOf = (
  run: AuditCheckRunView,
  now: Temporal.Instant,
  names: ReadonlyMap<string, string>,
): AuditCheckItem => ({
  ...run,
  result: auditCheckResult(run, now),
  requestedByName: run.requestedBy === null ? null : (names.get(run.requestedBy) ?? null),
});

const askersOf = (runs: readonly AuditCheckRunView[]): readonly string[] =>
  runs.flatMap(({ requestedBy }) => (requestedBy === null ? [] : [requestedBy]));

/** `security.query-audit-checks`. */
export async function listAuditChecks(
  deps: AuditCheckListDependencies,
  context: CallContext,
  input: AuditCheckListInput,
): Promise<Result<ListPage<AuditCheckItem>, AuditCheckListFailure>> {
  const { market } = context;
  const stray = Object.keys(input).find((key) => !LIST_KEYS.includes(key));
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const query = parseListQuery(input, SPEC);
  if (!query.ok) return query;
  const now = deps.clock.now();
  const filter = filterOf(input, now);
  if (!filter.ok) return filter;
  const { offset, limit } = pageWindow(query.value);
  if (offset >= MAX_PAGED_ROWS) return listQueryInvalid('page', 'range');
  const { sort, direction, paging } = query.value;
  const counted = paging === 'pages';
  const wanted = filter.value;
  if (wanted === 'none') return ok(listPage([], query.value, counted ? 0 : null));
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly AuditCheckRunView[]; readonly total: number | null },
    AuditCheckListFailure
  >(
    market,
    async () => {
      const page = await deps.checks.list(market, wanted, {
        ...{ sort, direction, offset, limit, counted },
      });
      return page === 'too-wide' ? tooWide() : ok(page);
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { rows, total } = read.value;
  const askers = askersOf(rows);
  const names = askers.length === 0 ? new Map() : await deps.names.namesOf(context, askers);
  return ok(
    listPage(
      rows.map((run) => itemOf(run, now, names)),
      query.value,
      total,
    ),
  );
}

/** `security.view-audit-check`: one check, with the findings that were open while it ran. */
export async function viewAuditCheck(
  deps: AuditCheckListDependencies,
  context: CallContext,
  id: string,
): Promise<Result<AuditCheckDetail, { readonly code: 'security.audit-check-not-found' }>> {
  const { market } = context;
  const missing = err({ code: 'security.audit-check-not-found' as const });
  const wanted = id.toLowerCase();
  if (!UUID.test(wanted)) return missing;
  const read = await deps.unitOfWork.run<
    {
      readonly run: AuditCheckRunDetail;
      readonly findings: readonly AuditCheckFindingView[];
      readonly total: number;
      readonly alerts: ReadonlyMap<string, string>;
    },
    { readonly code: 'security.audit-check-not-found' }
  >(
    market,
    async () => {
      const [run] = await deps.checks.byIds(market, [wanted]);
      if (run === undefined) return missing;
      const during = await deps.checks.findingsDuring(market, run, MAX_SHOWN_FINDINGS);
      const events = during.findings.flatMap(({ alertEventId }) => alertEventId ?? []);
      const alerts = await deps.alerts.idsByEvent(market, FINDING_ALERT_RULES, [
        ...new Set(events),
      ]);
      return ok({ run, ...during, alerts });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { run, findings, total, alerts } = read.value;
  const askers = askersOf([run]);
  const names = askers.length === 0 ? new Map() : await deps.names.namesOf(context, askers);
  return ok({
    ...run,
    ...itemOf(run, deps.clock.now(), names),
    found: findings.map(({ code, alertEventId, ...finding }) => ({
      ...finding,
      type: findingTypeOf(code),
      foundHere: finding.firstRunId === run.id,
      alertId: alertEventId === null ? null : (alerts.get(alertEventId) ?? null),
    })),
    foundTotal: total,
  });
}

// --- The file

const KIND_WORDS = { full: 'Full', incremental: 'Quick' } as const;
const RESULT_WORDS: Readonly<Record<AuditCheckResult, string>> = {
  'nothing-found': 'Nothing found',
  'problem-found': 'Problem found',
  'not-finished': 'Not finished',
  running: 'Running',
};
const COPY_WORDS: Readonly<Record<AuditAnchorState, string>> = {
  read: 'All of it compared',
  recent: 'Last days compared',
  unreadable: 'Could not be read',
  'not-set-up': 'Not set up',
};
const HEADERS: Readonly<Record<AuditCheckExportColumn, string>> = {
  finished: 'Finished (UTC)',
  'started-by': 'Started by',
  records: 'Records checked',
  findings: 'Findings',
  copy: 'Outside copy',
};
const CELLS: Readonly<Record<AuditCheckExportColumn, (item: AuditCheckItem) => ExportCell>> = {
  finished: (item) => item.finishedAt?.toString() ?? null,
  'started-by': (item) =>
    item.trigger === 'schedule' ? 'Schedule' : (item.requestedByName ?? item.requestedBy),
  records: (item) => item.sealsChecked,
  findings: (item) => item.findings,
  copy: (item) => (item.anchors === null ? null : COPY_WORDS[item.anchors]),
};

/**
 * `security.export-audit-checks`: the chosen checks (at most 200) or all that the filter matches (at
 * most 10,000; more is refused whole). The rows are read and named first; then one unit spends the
 * two-step code and writes the audit row, and only then does the file start.
 */
export async function exportAuditChecks(
  deps: AuditCheckListDependencies,
  context: CallContext,
  input: AuditCheckListInput,
): Promise<Result<ExportFile, AuditCheckExportFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const stray = Object.keys(input).find((key) => !AUDIT_CHECK_EXPORT_KEYS.includes(key));
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const format = parseExportFormat(input['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(input['columns'], AUDIT_CHECK_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const chosen = parseIds(input['ids']);
  if (!chosen.ok) return chosen;
  if (chosen.value !== null) {
    const both = AUDIT_CHECK_FILTER_KEYS.find((key) => input[key] !== undefined);
    if (both !== undefined) return listQueryInvalid(both, 'with-ids');
  }
  const now = deps.clock.now();
  const runs = await exportedRuns(deps, context, input, chosen.value, now);
  if (!runs.ok) return runs;
  // No rows are no file: the admin keeps the code.
  if (runs.value.length === 0) return err({ code: 'security.audit-check-not-found' });
  const askers = askersOf(runs.value);
  const names = askers.length === 0 ? new Map() : await deps.names.namesIfAnswered(context, askers);
  if (names === null) return err({ code: 'security.names-unavailable' });

  const written = await deps.unitOfWork.run<undefined, AuditCheckExportFailure>(
    context.market,
    async () => {
      const spent = await deps.stepUp.consume(context, SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      await deps.audit.record(
        context,
        AuditChecksExported.entry(AUDIT_LOG_TARGET_ID, {
          after: {
            format: format.value,
            rowCount: runs.value.length,
            selection: chosen.value === null ? 'filter' : 'rows',
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok(undefined);
    },
  );
  logger.log({
    msg: USE_CASE,
    outcome: written.ok ? 'done' : written.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!written.ok) return written;
  const header = ['Started (UTC)', 'Type', 'Result', ...columns.value.map((id) => HEADERS[id])];
  const lines = runs.value.map((run): readonly ExportCell[] => {
    const item = itemOf(run, now, names);
    return [
      item.startedAt.toString(),
      KIND_WORDS[item.kind],
      RESULT_WORDS[item.result],
      ...columns.value.map((id) => CELLS[id](item)),
      item.id,
    ];
  });
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'audit-checks',
      sheetName: 'Checks',
      day: now.toString().slice(0, 10),
      groups: oneGroup([[...header, 'Check ID'], ...lines]),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

// The rows are all here already; the export reads them as an async sequence.
async function* oneGroup(rows: readonly (readonly ExportCell[])[]) {
  yield await Promise.resolve(rows);
}

async function exportedRuns(
  deps: AuditCheckListDependencies,
  { market }: CallContext,
  input: AuditCheckListInput,
  chosen: readonly string[] | null,
  now: Temporal.Instant,
): Promise<Result<readonly AuditCheckRunView[], AuditCheckExportFailure>> {
  const query = parseListQuery({ sort: input['sort'], direction: input['direction'] }, SPEC);
  if (!query.ok) return query;
  const { sort, direction } = query.value;
  if (chosen !== null) {
    return deps.unitOfWork.run<readonly AuditCheckRunView[], AuditCheckExportFailure>(
      market,
      async () => {
        const rows = await deps.checks.byIds(market, chosen);
        if (rows.length < chosen.length) return err({ code: 'security.audit-check-not-found' });
        const sign = direction === 'asc' ? 1 : -1;
        const time = ({ startedAt }: AuditCheckRunView) => startedAt.epochMilliseconds;
        return ok([...rows].sort((a, b) => sign * (time(a) - time(b) || (a.id < b.id ? -1 : 1))));
      },
      { readOnly: true },
    );
  }
  const filter = filterOf(input, now);
  if (!filter.ok) return filter;
  const wanted = filter.value;
  if (wanted === 'none') return ok([]);
  return deps.unitOfWork.run<readonly AuditCheckRunView[], AuditCheckExportFailure>(
    market,
    async () => {
      const page = await deps.checks.list(market, wanted, {
        ...{ sort, direction, offset: 0, limit: LIST_EXPORT_MAX_ROWS + 1, counted: false },
      });
      if (page === 'too-wide') return tooWide();
      const size = checkExportSize(page.rows.length);
      return size.ok ? ok(page.rows) : size;
    },
    { readOnly: true },
  );
}
