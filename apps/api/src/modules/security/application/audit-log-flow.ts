import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditActionCatalogue } from '../../../platform/audit/audit-action-catalogue';
import { inAuditTimeRange } from '../../../platform/audit/audit-chain-policy';
import {
  AUDIT_LOG_COUNT_CAP,
  EMPTY_AUDIT_LOG_FILTER,
  type AuditLogActorType,
  type AuditLogCursor,
  type AuditLogEntry,
  type AuditLogFilter,
  type AuditLogReader,
  type AuditLogRow,
  type AuditLogSealInfo,
} from '../../../platform/audit/audit-log-reader';
import { auditTargetKey, type AuditTargetNames } from '../../../platform/audit/audit-target-names';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AuthorisationCheck, PermissionKey } from '../../../platform/authz';
import {
  listPage,
  listQueryInvalid,
  MAX_PAGED_ROWS,
  parseInstantRange,
  parseListQuery,
  type ListPage,
  type ListQueryFailure,
} from '../../../platform/list-query';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { AUDIT_LOG_TARGET_ID, AuditLogEntryViewed, AuditLogViewed } from '../domain/audit';
import {
  auditValueKeysOf,
  fieldsOfEntry,
  hasGuardedValue,
  hasTwoStepProof,
  listedFieldNames,
  type AuditFieldView,
} from '../domain/audit-log-fields';
import {
  AUDIT_LOG_VIEWS,
  type AuditLogDirectory,
  type AuditLogView,
  type DescribedAction,
} from './audit-log-directory';
import type { AdminNames } from './ports/admin-names';
import { AUDIT_ENTRIES_PER_HOUR, type AuditEntryLimit } from './ports/audit-entry-limit';
import { adminAccountId } from './respond-flow';

// The admin Activity list and one record of it (platform-audit.md 10; ADR-0009). Reading the audit
// is itself audited: the list once per admin, Market and hour, a record once per admin, record and
// hour. The row is written before the answer leaves; when it cannot be written nothing is shown.
// Two requests at the same moment may write two rows; that is harmless.

export interface AuditLogDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly log: AuditLogReader;
  readonly catalogue: AuditActionCatalogue;
  readonly directory: AuditLogDirectory;
  readonly targets: AuditTargetNames;
  readonly names: AdminNames;
  readonly authorisation: AuthorisationCheck;
  readonly limit: AuditEntryLimit;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly markets: Pick<MarketRegistry, 'get'>;
}

export type AuditLogInput = Readonly<Record<string, unknown>>;
export type AuditLogListFailure = ListQueryFailure | { readonly code: 'access.denied' };
export type AuditLogEntryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'security.audit-entry-not-found' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number };

/**
 * Who acted. `staff`: a member of Mondapac's team, by name. `account`: an account this page does
 * not name (a buyer, a person of a seller's team, or one identity could not name). `anonymous`:
 * a person who was not signed in. `system`: a job or the platform.
 */
export interface AuditActorView {
  readonly kind: 'staff' | 'account' | 'anonymous' | 'system';
  readonly id: string | null;
  readonly name: string | null;
}

export interface AuditLogItem extends DescribedAction {
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly actor: AuditActorView;
  readonly actingAs: boolean;
  readonly action: string;
  readonly target: {
    readonly type: string;
    readonly id: string;
    /** Null when the record has no name this admin may see; it says no more than that. */
    readonly name: string | null;
  };
  readonly correlationId: string;
  /** Names only. */
  readonly fields: readonly string[];
}

export interface AuditLogListPage extends ListPage<AuditLogItem> {
  /** More rows match than `total` says ("10,000+"). */
  readonly totalCapped: boolean;
  /** The `after` of the next page; null on the last. */
  readonly next: string | null;
}

export interface AuditLogEntryView extends Omit<AuditLogItem, 'fields'> {
  readonly fields: readonly AuditFieldView[];
  /** The act was confirmed with a two-step code, as the row records it. */
  readonly twoStep: boolean;
  /** The place in the sealed chain; null while the row waits for the sealer. */
  readonly seal: AuditLogSealInfo | null;
  /** Rows of the same request, this one included, up to 10,001. */
  readonly sameRequest: number;
  /** The Market's currency: the unit of a field that holds a bare number of minor units. */
  readonly currency: string;
}

export const AUDIT_LOG_PAGE_SIZE = 25;
export const AUDIT_LOG_MAX_PAGE_SIZE = 100;

/** The keys that pick the rows, shared by the list and the export. */
export const AUDIT_LOG_FILTER_KEYS = [
  'view',
  'q',
  'from',
  'to',
  'actor',
  'actorType',
  'module',
  'area',
  'action',
  'seller',
  'targetType',
  'target',
  'request',
] as const;
const LIST_KEYS: ReadonlySet<string> = new Set([
  ...AUDIT_LOG_FILTER_KEYS,
  'sort',
  'direction',
  'paging',
  'page',
  'pageSize',
  'after',
]);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REQUEST = /^[A-Za-z0-9._-]{8,128}$/;
const CURSOR = /^(\d{12,15})_([0-9a-f-]{36})$/;
const MAX_TARGET = 128;
export const MAX_AUDIT_SEARCH = 80;

const ACTOR_TYPES: Readonly<Record<string, readonly AuditLogActorType[]>> = {
  account: ['USER'],
  anonymous: ['ANONYMOUS'],
  system: ['SYSTEM'],
};
const VIEW_ACTORS: Partial<Record<AuditLogView, readonly AuditLogActorType[]>> = {
  people: ['USER', 'ANONYMOUS'],
  system: ['SYSTEM'],
};

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';
const cursorOf = (row: AuditLogRow): string => `${row.occurredAt.epochMilliseconds}_${row.id}`;

function parseCursor(value: unknown): AuditLogCursor | null {
  const match = typeof value === 'string' ? CURSOR.exec(value) : null;
  if (match === null || !UUID.test(match[2]!)) return null;
  const occurredAt = Temporal.Instant.fromEpochMilliseconds(Number(match[1]));
  return inAuditTimeRange(occurredAt) ? { occurredAt, id: match[2]! } : null;
}

/** A filter of the list; the search is resolved by {@link searchOf}, which may ask a module. */
interface ParsedFilter extends AuditLogFilter {
  readonly search: string | null;
  readonly selector: {
    readonly view: AuditLogView;
    readonly module: string | null;
    readonly area: string | null;
    readonly action: string | null;
  };
}

export function parseFilter(
  directory: AuditLogDirectory,
  input: AuditLogInput,
): Result<ParsedFilter, ListQueryFailure> {
  const fields: { path: string; code: string }[] = [];
  /** A text parameter that passes `accept`, else null with the reason noted. */
  const take = (path: string, code: string, accept: (value: string) => boolean): string | null => {
    const raw = input[path];
    if (absent(raw)) return null;
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value !== '' && accept(value)) return value;
    fields.push({ path, code });
    return null;
  };
  const uuid = (path: string): string | null =>
    take(path, 'format', (value) => UUID.test(value.toLowerCase()))?.toLowerCase() ?? null;

  const view = (take('view', 'value', (value) =>
    AUDIT_LOG_VIEWS.some((candidate) => candidate === value),
  ) ?? 'all') as AuditLogView;
  const actorType = take('actorType', 'value', (value) => Object.hasOwn(ACTOR_TYPES, value));
  const module = take('module', 'value', (value) => directory.isModule(value));
  const area = take('area', 'value', (value) => directory.isArea(value));
  const action = take('action', 'value', (value) => directory.isAction(value));
  const targetType = take('targetType', 'value', (value) => directory.isTargetType(value));
  const targetId = take('target', 'format', (value) => value.length <= MAX_TARGET && plain(value));
  const correlationId = take('request', 'format', (value) => REQUEST.test(value));
  const search = take('q', 'format', (value) => value.length <= MAX_AUDIT_SEARCH && plain(value));
  const actorId = uuid('actor');
  const sellerId = uuid('seller');
  const range = parseInstantRange(input, '');
  if (!range.ok) fields.push(...range.error.fields);
  else {
    for (const path of ['from', 'to'] as const) {
      const moment = range.value[path];
      if (moment !== null && !inAuditTimeRange(moment)) fields.push({ path, code: 'range' });
    }
  }
  if (fields.length > 0 || !range.ok) return err({ code: 'validation.failed', fields });

  let actorTypes = VIEW_ACTORS[view] ?? null;
  if (actorType !== null) {
    const chosen = ACTOR_TYPES[actorType]!;
    // The view and the chip are both kept: System with "an account" matches nothing.
    actorTypes = actorTypes === null ? chosen : chosen.filter((type) => actorTypes!.includes(type));
  }
  return ok({
    ...EMPTY_AUDIT_LOG_FILTER,
    from: range.value.from,
    to: range.value.to,
    actorTypes,
    actorId,
    targetType,
    targetId,
    correlationId,
    sellerId,
    search,
    selector: { view, module, area, action },
  });
}

const plain = (value: string): boolean => !/[\p{Cc}\p{Cf}]/u.test(value);

/**
 * The search box: a pasted id finds the rows about it; a number people use (an order number) the
 * rows about that record, when its module shows it to this admin; anything else the actions whose
 * name holds every word. The text itself never reaches the audit.
 */
export async function resolved(
  deps: AuditLogDependencies,
  context: CallContext,
  parsed: ParsedFilter,
): Promise<AuditLogFilter> {
  const { search, selector, ...filter } = parsed;
  let aboutId: string | null = null;
  if (search !== null) {
    const lower = search.toLowerCase();
    aboutId = UUID.test(lower) ? lower : await deps.targets.find(context, search);
  }
  const text = aboutId === null ? search : null;
  return { ...filter, aboutId, actions: deps.directory.actionsOf({ ...selector, text }) };
}

const HOUR = { hours: 1 } as const;

/** Whether the admin's view of the list or of this record still has to be recorded. */
async function viewIsNew(
  deps: AuditLogDependencies,
  context: CallContext,
  accountId: string,
  action: string,
  targetId: string,
): Promise<boolean> {
  return !(await deps.log.hasOwnAct(context.market, {
    actorId: accountId,
    action,
    targetId,
    since: deps.clock.now().subtract(HOUR),
  }));
}

/** Writes the view; throws when it cannot, so that nothing is shown without its row. */
async function recordView(
  deps: AuditLogDependencies,
  context: CallContext,
  entry: Parameters<AuditWriter['record']>[1],
): Promise<void> {
  const written = await deps.unitOfWork.run<undefined, never>(context.market, async () => {
    await deps.audit.record(context, entry);
    return ok(undefined);
  });
  if (!written.ok) throw new Error('security.audit-log: the view could not be recorded');
}

export function itemOf(
  deps: AuditLogDependencies,
  row: AuditLogRow,
  staff: ReadonlyMap<string, string>,
  targets: ReadonlyMap<string, string>,
): AuditLogItem {
  const name = row.actorId === null ? undefined : staff.get(row.actorId);
  const actor: AuditActorView =
    row.actorType === 'SYSTEM'
      ? { kind: 'system', id: null, name: null }
      : row.actorType === 'ANONYMOUS'
        ? { kind: 'anonymous', id: null, name: null }
        : { kind: name === undefined ? 'account' : 'staff', id: row.actorId, name: name ?? null };
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    actor,
    actingAs: row.actingAsId !== null,
    action: row.action,
    ...deps.directory.describe(row.action),
    target: {
      type: row.targetType,
      id: row.targetId,
      name: targets.get(auditTargetKey(row)) ?? null,
    },
    correlationId: row.correlationId,
    fields: listedFieldNames(row.fields),
  };
}

/** The names of a page, read outside any unit of work with the caller's own context. */
async function namesFor(
  deps: AuditLogDependencies,
  context: CallContext,
  rows: readonly AuditLogRow[],
) {
  const accounts = rows.flatMap((row) => (row.actorId === null ? [] : [row.actorId]));
  const [staff, targets] = await Promise.all([
    accounts.length === 0
      ? Promise.resolve(new Map<string, string>())
      : deps.names.namesOf(context, accounts),
    deps.targets.namesOf(context, rows),
  ]);
  return { staff, targets };
}

/** `security.list-audit-log`: one page of the Market's audit by time. */
export async function listAuditLog(
  deps: AuditLogDependencies,
  context: CallContext,
  input: AuditLogInput,
): Promise<Result<AuditLogListPage, AuditLogListFailure>> {
  const viewer = adminAccountId(context);
  if (viewer === null) return err({ code: 'access.denied' });
  const record = input ?? {};
  const stray = Object.keys(record).find((key) => !LIST_KEYS.has(key));
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const query = parseListQuery(record, {
    sorts: ['occurred'],
    defaultSort: 'occurred',
    defaultPageSize: AUDIT_LOG_PAGE_SIZE,
    maxPageSize: AUDIT_LOG_MAX_PAGE_SIZE,
    maxPage: MAX_PAGED_ROWS,
  });
  if (!query.ok) return query;
  const { page, pageSize, paging, direction } = query.value;
  const offset = (page - 1) * pageSize;
  if (offset + pageSize >= MAX_PAGED_ROWS) return listQueryInvalid('page', 'range');
  let after: AuditLogCursor | null = null;
  if (!absent(record.after)) {
    after = parseCursor(record.after);
    if (after === null) return listQueryInvalid('after', 'format');
  }
  const parsed = parseFilter(deps.directory, record);
  if (!parsed.ok) return parsed;
  const filter = await resolved(deps, context, parsed.value);

  const { market } = context;
  const read = await deps.unitOfWork.run<
    { rows: readonly AuditLogRow[]; count: number | null; isNew: boolean },
    never
  >(
    market,
    async () => {
      // One row more than the page says whether another page follows, in both paging modes.
      const rows = await deps.log.page(market, filter, {
        direction,
        after,
        offset: after === null ? offset : 0,
        limit: pageSize + 1,
      });
      const count = paging === 'pages' ? await deps.log.count(market, filter) : null;
      const isNew = await viewIsNew(
        deps,
        context,
        viewer,
        AuditLogViewed.action,
        AUDIT_LOG_TARGET_ID,
      );
      return ok({ rows, count, isNew });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('security.list-audit-log: the read failed');
  const { rows, count, isNew } = read.value;
  if (isNew) await recordView(deps, context, AuditLogViewed.entry(AUDIT_LOG_TARGET_ID, {}));

  const shown = rows.slice(0, pageSize);
  const hasNext = rows.length > pageSize;
  const names = await namesFor(deps, context, shown);
  return ok({
    ...listPage(shown, query.value, count === null ? null : Math.min(count, AUDIT_LOG_COUNT_CAP)),
    items: shown.map((row) => itemOf(deps, row, names.staff, names.targets)),
    hasNext,
    totalCapped: count !== null && count > AUDIT_LOG_COUNT_CAP,
    next: hasNext ? cursorOf(shown[shown.length - 1]!) : null,
  });
}

/** `security.view-audit-log-entry`: one record with its values, seal and the size of its request. */
export async function viewAuditLogEntry(
  deps: AuditLogDependencies,
  context: CallContext,
  input: { readonly entryId: unknown },
): Promise<Result<AuditLogEntryView, AuditLogEntryFailure>> {
  const viewer = adminAccountId(context);
  if (viewer === null) return err({ code: 'access.denied' });
  const counted = await deps.limit.count(context, viewer);
  if (counted.count > AUDIT_ENTRIES_PER_HOUR) {
    return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
  }
  const id = typeof input?.entryId === 'string' ? input.entryId.trim().toLowerCase() : '';
  if (!UUID.test(id)) return err({ code: 'security.audit-entry-not-found' });

  const { market } = context;
  const read = await deps.unitOfWork.run<
    { entry: AuditLogEntry | null; sameRequest: number; isNew: boolean },
    never
  >(
    market,
    async () => {
      const entry = await deps.log.entry(market, id);
      if (entry === null) return ok({ entry, sameRequest: 0, isNew: false });
      const sameRequest = await deps.log.count(market, {
        ...EMPTY_AUDIT_LOG_FILTER,
        correlationId: entry.correlationId,
      });
      const isNew = await viewIsNew(deps, context, viewer, AuditLogEntryViewed.action, id);
      return ok({ entry, sameRequest, isNew });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('security.view-audit-log-entry: the read failed');
  const { entry, sameRequest, isNew } = read.value;
  if (entry === null) return err({ code: 'security.audit-entry-not-found' });
  if (isNew) {
    await recordView(deps, context, AuditLogEntryViewed.entry(id as Id<'AuditLogEntry'>, {}));
  }

  const definition = deps.catalogue.get(entry.action);
  const { staff, targets } = await namesFor(deps, context, [entry]);
  return ok({
    ...itemOf(deps, entry, staff, targets),
    fields: fieldsOfEntry(
      definition,
      deps.directory.kindsOf(entry.action),
      entry,
      hasGuardedValue(definition, entry.targetId) &&
        (await holds(
          deps,
          context,
          'security.view-audit-log-entry',
          auditValueKeysOf(entry.action),
        )) === true,
    ),
    twoStep: hasTwoStepProof(entry.before, entry.after),
    seal: entry.seal,
    sameRequest,
    currency: deps.markets.get(market.marketId).defaultCurrency,
  });
}

/** Whether the caller also holds the owning module's keys: no key is no, a failed check is null. */
export async function holds(
  deps: AuditLogDependencies,
  context: CallContext,
  /** The use case that asks. */
  name: string,
  keys: readonly string[] | null,
): Promise<boolean | null> {
  if (keys === null) return false;
  try {
    const decision = await deps.authorisation.check(context, {
      name,
      rule: { kind: 'permissions', allOf: keys as readonly [PermissionKey, ...PermissionKey[]] },
    });
    return decision.allowed;
  } catch {
    return null;
  }
}
