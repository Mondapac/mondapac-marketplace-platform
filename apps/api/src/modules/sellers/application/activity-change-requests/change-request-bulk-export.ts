import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type ExportInputFailure,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../../platform/list-export';
import { ActivityChangeRequestsExported } from '../../domain/audit';
import {
  ACTIVITY_REQUEST_BULK_MAX,
  parseRequestId,
  type ActivityChangeRequestRecord,
} from '../../domain/seller-activity-change-request';
import type { ActivityFieldProblem } from '../../domain/seller-business-activities';
import type { ActivityLabel, BusinessActivityLabels } from '../ports/business-activity-directory';
import {
  approveRequest,
  queueItemOf,
  selectorOf,
  sellerFactsOf,
  sortOf,
  turnDownRequest,
  type ChangeRequestDependencies,
  type ChangeRequestFailure,
  type QueueItem,
  type QueueReadDependencies,
} from './change-request-flow';

// Bulk Approve and Turn down of the Requests queue, and its CSV or XLSX file (business activities
// v2 phase 3; super list).

/** Codes of a row another decision or edit got to first: skipped, as other queues do. */
const SKIPPED_CODES: ReadonlySet<string> = new Set(['activity-request.not-open', 'conflict.stale']);

export interface BulkDecideResultRow {
  readonly id: string;
  /**
   * `skipped`: decided or changed meanwhile (not open, stale), never forced; `failed`: anything
   * else (gone, an activity no longer active, unavailable).
   */
  readonly outcome: 'done' | 'skipped' | 'failed';
  /** A stable code when it was not decided. */
  readonly reason?: string;
}

export interface BulkDecideAnswer {
  readonly action: 'approve' | 'turn-down';
  readonly results: readonly BulkDecideResultRow[];
  readonly counts: { readonly done: number; readonly skipped: number; readonly failed: number };
}

export type BulkDecideFailure =
  ChangeRequestFailure | { readonly code: 'batch.too-large'; readonly max: number };

const invalid = (path: string, code: string): Result<never, ChangeRequestFailure> =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

/**
 * `{ action, items: [{ id, version }], reason? }`: up to 50 requests, each decided on its own with
 * the single decision (its own unit, re-checked); one failing never stops the others. A turn-down
 * needs the reason, shared by every row.
 */
export async function bulkDecide(
  deps: ChangeRequestDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<BulkDecideAnswer, BulkDecideFailure>> {
  if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return invalid('', 'type');
  const record = body as Record<string, unknown>;
  const unknown = Object.keys(record).find((key) => !['action', 'items', 'reason'].includes(key));
  if (unknown !== undefined) return invalid(unknown.slice(0, 64), 'unknown-field');
  const action = record['action'];
  if (action !== 'approve' && action !== 'turn-down') return invalid('action', 'value');
  const raw = record['items'];
  if (!Array.isArray(raw)) return invalid('items', 'type');
  if (raw.length === 0) return invalid('items', 'required');
  if (raw.length > ACTIVITY_REQUEST_BULK_MAX) {
    return err({ code: 'batch.too-large', max: ACTIVITY_REQUEST_BULK_MAX });
  }
  const items: { id: string; version: unknown }[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return invalid(`items.${index}`, 'type');
    }
    const item = entry as Record<string, unknown>;
    const extra = Object.keys(item).find((key) => key !== 'id' && key !== 'version');
    if (extra !== undefined) return invalid(`items.${index}.${extra.slice(0, 32)}`, 'unknown');
    const id = parseRequestId(item['id']);
    if (id === null) return invalid(`items.${index}.id`, 'format');
    if (seen.has(id)) return invalid(`items.${index}.id`, 'duplicate');
    seen.add(id);
    items.push({ id, version: item['version'] });
  }
  const reason = record['reason'];
  const results: BulkDecideResultRow[] = [];
  for (const item of items) {
    const decisionBody =
      reason === undefined ? { version: item.version } : { version: item.version, reason };
    const done =
      action === 'approve'
        ? await approveRequest(deps, context, item.id, decisionBody)
        : await turnDownRequest(deps, context, item.id, decisionBody);
    if (done.ok) {
      results.push({ id: item.id, outcome: 'done' });
      continue;
    }
    // A bad reason is the same for every row: refuse the whole request on the first one.
    if (done.error.code === 'validation.failed') {
      const fields = done.error.fields;
      if (fields.some((field) => field.path === 'reason' || field.path === 'version')) {
        if (results.length === 0) return err(done.error);
      }
    }
    results.push({
      id: item.id,
      outcome: SKIPPED_CODES.has(done.error.code) ? 'skipped' : 'failed',
      reason: done.error.code,
    });
  }
  return ok({
    action,
    results,
    counts: {
      done: results.filter((row) => row.outcome === 'done').length,
      skipped: results.filter((row) => row.outcome === 'skipped').length,
      failed: results.filter((row) => row.outcome === 'failed').length,
    },
  });
}

// ---- The file ----

export interface QueueExportDependencies extends QueueReadDependencies {
  readonly activityLabels: BusinessActivityLabels;
  readonly audit: AuditWriter;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

export type QueueExportFailure = ChangeRequestFailure | ExportInputFailure | ExportTooLarge;

export const REQUEST_EXPORT_COLUMNS = ['current', 'decided-by', 'request-id'] as const;
type ExportColumn = (typeof REQUEST_EXPORT_COLUMNS)[number];
export const REQUEST_EXPORT_MAX_IDS = 200;
const EXPORT_CHUNK = 100;
const EXPORT_KEYS = new Set<string>([
  'view',
  'q',
  'activityId',
  'sellerId',
  'from',
  'to',
  'sort',
  'direction',
  'format',
  'columns',
  'ids',
]);

const BASE_HEADERS = [
  'Requested',
  'Store',
  'Status',
  'Main activity before',
  'Requested main activity',
  'Requested extra activities',
  'Added',
  'Removed',
  'Note',
  'Decided',
  'Reason',
];
const COLUMN_HEADERS: Readonly<Record<ExportColumn, string>> = {
  current: 'Activities now',
  'decided-by': 'Decided by',
  'request-id': 'Request ID',
};
const STATUS_WORDS = {
  open: 'Open',
  approved: 'Approved',
  'turned-down': 'Turned down',
  withdrawn: 'Withdrawn',
} as const;

const nameOf = (labels: ReadonlyMap<string, ActivityLabel>, id: string | null): string =>
  id === null ? '' : (labels.get(id)?.name ?? 'Unknown activity');
const namesOf = (labels: ReadonlyMap<string, ActivityLabel>, ids: readonly string[]): string =>
  ids.map((id) => nameOf(labels, id)).join(', ');

function rowOf(
  item: QueueItem,
  labels: ReadonlyMap<string, ActivityLabel>,
  columns: readonly ExportColumn[],
): ExportCell[] {
  const cells: ExportCell[] = [
    item.requestedAt.toString(),
    item.storeName ?? '',
    STATUS_WORDS[item.status],
    nameOf(labels, item.before.mainActivityId),
    nameOf(labels, item.requested.mainActivityId),
    namesOf(labels, item.requested.extraActivityIds),
    namesOf(labels, item.added),
    namesOf(labels, item.removed),
    item.note,
    item.decidedAt === null ? '' : item.decidedAt.toString(),
    item.reason ?? '',
  ];
  for (const column of columns) {
    if (column === 'current') {
      const now = item.current;
      cells.push(
        namesOf(
          labels,
          now.mainActivityId === null
            ? now.extraActivityIds
            : [now.mainActivityId, ...now.extraActivityIds],
        ),
      );
    } else if (column === 'decided-by') {
      const by = item.decidedBy;
      cells.push(
        by === null
          ? ''
          : by.kind === 'staff'
            ? (by.name ?? 'Staff')
            : by.kind === 'seller'
              ? 'Seller'
              : 'Former staff',
      );
    } else {
      cells.push(item.id);
    }
  }
  return cells;
}

/**
 * The queue as a CSV or XLSX file: the chosen `ids` (at most 200; an unknown one refuses the
 * whole file) or every request the selector matches (at most 10,000), in the list's sort. The
 * activity names come from catalog; the download is audited before the file is built.
 */
export async function exportQueue(
  deps: QueueExportDependencies,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<ExportFile, QueueExportFailure>> {
  if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const unknown = Object.keys(input).find((key) => !EXPORT_KEYS.has(key));
  if (unknown !== undefined) return invalid(unknown.slice(0, 64), 'unknown');
  const format = parseExportFormat(input['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(input['columns'], REQUEST_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const { market } = context;
  const fields: ActivityFieldProblem[] = [];
  const filter = selectorOf(input, fields);
  const sort = sortOf(input, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  let ids: readonly Id<'SellerActivityChangeRequest'>[];
  let selection: 'ids' | 'matching';
  if (input['ids'] !== undefined && input['ids'] !== '') {
    if (typeof input['ids'] !== 'string') return invalid('ids', 'type');
    const listed = parseExportIds(input['ids'], REQUEST_EXPORT_MAX_IDS, parseRequestId);
    if (!listed.ok) return listed;
    const wanted = listed.value;
    const found = await deps.unitOfWork.run<readonly ActivityChangeRequestRecord[], never>(
      market,
      async () => ok(await deps.activityChangeRequests.byIds(market, wanted)),
      { readOnly: true },
    );
    if (!found.ok) return err({ code: 'sellers.unavailable' });
    const have = new Set(found.value.map((row) => row.id));
    if (wanted.some((id) => !have.has(id))) return err({ code: 'activity-request.not-found' });
    ids = wanted;
    selection = 'ids';
  } else {
    const picked = await deps.unitOfWork.run<
      { readonly found: readonly Id<'SellerActivityChangeRequest'>[]; readonly total: number },
      never
    >(
      market,
      async () => {
        const found = await deps.activityChangeRequests.ids(
          market,
          filter,
          sort,
          LIST_EXPORT_MAX_ROWS + 1,
        );
        if (found.length <= LIST_EXPORT_MAX_ROWS) return ok({ found, total: found.length });
        return ok({ found, total: await deps.activityChangeRequests.count(market, filter) });
      },
      { readOnly: true },
    );
    if (!picked.ok) return err({ code: 'sellers.unavailable' });
    const size = checkExportSize(picked.value.found.length, picked.value.total);
    if (!size.ok) return size;
    ids = picked.value.found;
    selection = 'matching';
  }
  const recorded = await deps.unitOfWork.run<true, never>(market, async () => {
    await deps.audit.record(
      context,
      ActivityChangeRequestsExported.entry('activity-change-requests', {
        after: { format: format.value, selection, rowCount: ids.length },
      }),
    );
    return ok(true);
  });
  if (!recorded.ok) return err({ code: 'sellers.unavailable' });
  const chosen = columns.value;
  async function* rows(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    yield [[...BASE_HEADERS, ...chosen.map((column) => COLUMN_HEADERS[column])]];
    for (let start = 0; start < ids.length; start += EXPORT_CHUNK) {
      const chunk = ids.slice(start, start + EXPORT_CHUNK);
      const read = await deps.unitOfWork.run<
        {
          readonly rows: readonly ActivityChangeRequestRecord[];
          readonly facts: Awaited<ReturnType<typeof sellerFactsOf>>;
        },
        never
      >(
        market,
        async () => {
          const found = await deps.activityChangeRequests.byIds(market, chunk);
          return ok({ rows: found, facts: await sellerFactsOf(deps, context, found) });
        },
        { readOnly: true },
      );
      if (!read.ok) throw new Error('sellers.activity-requests-export: the read failed');
      const activityIds = new Set<Id<'BusinessActivity'>>();
      for (const row of read.value.rows) {
        for (const set of [row.before, row.requested, read.value.facts.current.get(row.sellerId)]) {
          if (set === undefined) continue;
          if (set.mainActivityId !== null) activityIds.add(set.mainActivityId);
          for (const id of set.extraActivityIds) activityIds.add(id);
        }
      }
      const labels = await deps.activityLabels.labelsOf(context, [...activityIds]);
      if (!labels.ok) throw new Error('sellers.activity-requests-export: no activity names');
      const deciderIds = [
        ...new Set(
          read.value.rows.flatMap((row) =>
            row.decidedBy !== null && row.status !== 'withdrawn' ? [row.decidedBy] : [],
          ),
        ),
      ];
      let deciders: Awaited<ReturnType<QueueReadDependencies['actors']['labelsOf']>> = new Map();
      if (chosen.includes('decided-by') && deciderIds.length > 0) {
        try {
          deciders = await deps.actors.labelsOf(context, deciderIds);
        } catch {
          deciders = new Map();
        }
      }
      const byId = new Map(
        read.value.rows.map((row) => [row.id, queueItemOf(row, read.value.facts, deciders)]),
      );
      yield chunk.flatMap((id) => {
        const item = byId.get(id);
        return item === undefined ? [] : [rowOf(item, labels.value, chosen)];
      });
    }
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'business-activity-requests',
      sheetName: 'Requests',
      day: deps.clock.now().toString().slice(0, 10),
      groups: rows(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
