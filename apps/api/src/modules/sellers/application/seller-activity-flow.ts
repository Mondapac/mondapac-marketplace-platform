import { inAuditTimeRange } from '../../../platform/audit/audit-chain-policy';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuthorisationCheck } from '../../../platform/authz';
import { AUDIT_ACTION_WORDS } from '../../../platform/audit/audit-action-words';
import type { ChangeActorLabel, ChangeActorSource } from '../../../platform/audit/change-trail';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import {
  MAX_SUBJECT_ACTIVITY_PAGE,
  type SubjectActivityActorType,
  type SubjectActivityFilter,
  type SubjectActivityReader,
  type SubjectActivityRow,
  type SubjectActivityScope,
  type SubjectActivitySort,
} from '../../../platform/audit/subject-activity-reader';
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
} from '../../../platform/list-export';
import { listPage, MAX_PAGED_ROWS, parseListQuery } from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SECURITY_AUDIT_LOG_VIEW } from '../../security';
import { SellerActivityExported } from '../domain/audit';
import {
  actionTextOf,
  actionWords,
  areaOf,
  SELLER_ACTIVITY_AREA_IDS,
  SELLER_ACTIVITY_EXPORT_COLUMNS,
  SELLER_ACTIVITY_IGNORED_KEYS,
  SELLER_ACTIVITY_SEARCH,
  SELLER_ACTIVITY_SIDE_TYPES,
  SELLER_ACTIVITY_TARGET_TYPES,
  SELLER_ACTIVITY_VIEWS,
  typesOfArea,
  type SellerActivityArea,
  type SellerActivityExportColumn,
  type SellerActivityView,
} from '../domain/seller-activity';
import type { SellerFileRepository } from './ports/seller-file.repository';

// The Activity tab of the admin seller page (seller page v2, phase 9) as a super list, and its
// file. The rows come from the platform's subject activity reader over every module's audit rows
// whose target is this seller, and those that only name this seller in a side, which are shown to
// an admin who may also see the audit log (`security.audit-log.view`); names come from identity (admins by display name, anyone else not
// named). Who, which action, which fields and when: never a value or a reason text.

export interface SellerActivityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly activity: SubjectActivityReader;
  readonly actors: ChangeActorSource;
  readonly authorisation: AuthorisationCheck;
  readonly audit: AuditWriter;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

/**
 * Who acted, as an admin may see it: `staff` is an admin named by display name; `person` is an
 * account that is not named (a member of the seller's team, or a former admin); `system` is a job
 * or the platform; `sign-up` is a request with no session (an invitation link).
 */
export type SellerActivityActorKind = 'staff' | 'person' | 'system' | 'sign-up';

export interface SellerActivityItem {
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly actor: { readonly kind: SellerActivityActorKind; readonly name: string | null };
  /** An admin acted as the seller (Login as Seller). */
  readonly actingAs: boolean;
  readonly action: string;
  readonly area: SellerActivityArea;
  readonly fields: readonly string[];
}

export interface SellerActivityPage {
  readonly items: readonly SellerActivityItem[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
  /** Rows per view, whatever the search and filters. */
  readonly counts: Readonly<Record<SellerActivityView, number>>;
}

export type SellerActivityFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.activity-row-not-found' };

export type SellerActivityExportFailure =
  SellerActivityFailure | ExportInputFailure | ExportTooLarge;

type Input = Readonly<Record<string, unknown>>;
type Fields = { path: string; code: string }[];

export const SELLER_ACTIVITY_PAGE_SIZE = 25;
export const SELLER_ACTIVITY_MAX_PAGE_SIZE = 100;
export const SELLER_ACTIVITY_EXPORT_MAX_IDS = 200;
const EXPORT_CHUNK = 500;
/** identity names at most 100 accounts per call. */
const NAME_BATCH = 100;

const SELECTOR_KEYS = ['view', 'area', 'q', 'from', 'to'];
const LIST_KEYS = new Set([
  'sellerId',
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'paging',
  'page',
  'pageSize',
]);
const EXPORT_KEYS = new Set([
  'sellerId',
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'format',
  'columns',
  'ids',
]);

const VIEW_ACTORS: Readonly<
  Record<SellerActivityView, readonly SubjectActivityActorType[] | null>
> = {
  all: null,
  people: ['USER', 'ANONYMOUS'],
  system: ['SYSTEM'],
};

/** `named`: with the rows that name the seller only in a side ({@link mayReadNamed}). */
const scopeOf = (sellerId: Id<'Seller'>, named: boolean): SubjectActivityScope => ({
  targetTypes: SELLER_ACTIVITY_TARGET_TYPES,
  sideTargetTypes: named ? SELLER_ACTIVITY_SIDE_TYPES : [],
  targetId: sellerId,
  ignoreKeys: SELLER_ACTIVITY_IGNORED_KEYS,
});

/**
 * Whether the caller also holds the key of the audit log: the rows about other records that name
 * this seller are that log's, not the seller page's. A refusal or a failure is no.
 */
async function mayReadNamed(
  deps: SellerActivityDependencies,
  context: CallContext,
): Promise<boolean> {
  try {
    const decision = await deps.authorisation.check(context, {
      name: 'sellers.list-seller-activity',
      rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_LOG_VIEW.key] },
    });
    return decision.allowed;
  } catch {
    return false;
  }
}

const unknownKey = (input: Input, known: ReadonlySet<string>): string | null =>
  Object.keys(input).find((key) => !known.has(key)) ?? null;

function instant(fields: Fields, input: Input, path: 'from' | 'to'): Temporal.Instant | null {
  const value = input[path];
  if (value === undefined || value === '') return null;
  try {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
      const moment = Temporal.Instant.from(value);
      // Outside it PostgreSQL cannot read the instant, and the log holds no row.
      if (inAuditTimeRange(moment)) return moment;
      fields.push({ path, code: 'range' });
      return null;
    }
  } catch {
    // refused below
  }
  fields.push({ path, code: 'format' });
  return null;
}

/** The selector of the list and of an export of "all matching". */
function filterOf(
  fields: Fields,
  sellerId: Id<'Seller'>,
  input: Input,
  named: boolean,
): SubjectActivityFilter {
  let view: SellerActivityView = 'all';
  if (input.view !== undefined && input.view !== '') {
    const found = SELLER_ACTIVITY_VIEWS.find((candidate) => candidate === input.view);
    if (found === undefined) fields.push({ path: 'view', code: 'value' });
    else view = found;
  }
  let area: SellerActivityArea | null = null;
  if (input.area !== undefined && input.area !== '') {
    const found = SELLER_ACTIVITY_AREA_IDS.find((candidate) => candidate === input.area);
    // An area with only rows of the audit log is no choice without that log's key.
    if (found === undefined || typesOfArea(found, named).length === 0) {
      fields.push({ path: 'area', code: 'value' });
    } else area = found;
  }
  let actionText: string | null = null;
  if (input.q !== undefined && input.q !== '') {
    if (typeof input.q !== 'string' || !SELLER_ACTIVITY_SEARCH.test(input.q)) {
      fields.push({ path: 'q', code: 'format' });
    } else {
      actionText = actionTextOf(input.q);
    }
  }
  const from = instant(fields, input, 'from');
  const to = instant(fields, input, 'to');
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  return {
    ...scopeOf(sellerId, named),
    onlyTargetTypes: area === null ? null : typesOfArea(area, named),
    actorTypes: VIEW_ACTORS[view],
    actionText,
    from,
    to,
  };
}

function sortOf(fields: Fields, input: Input): SubjectActivitySort {
  const sort: { key: SubjectActivitySort['key']; direction: 'asc' | 'desc' } = {
    key: 'occurred',
    direction: 'desc',
  };
  if (input.sort !== undefined && input.sort !== '') {
    if (input.sort === 'occurred' || input.sort === 'action') sort.key = input.sort;
    else fields.push({ path: 'sort', code: 'value' });
    // A to Z by default for the action, newest first for the time.
    if (sort.key === 'action') sort.direction = 'asc';
  }
  if (input.direction !== undefined && input.direction !== '') {
    if (input.direction === 'asc' || input.direction === 'desc') sort.direction = input.direction;
    else fields.push({ path: 'direction', code: 'value' });
  }
  return sort;
}

function sellerOf(context: CallContext, input: Input): Result<Id<'Seller'>, SellerActivityFailure> {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const raw = input?.sellerId;
  const parsed = typeof raw === 'string' ? parseId<'Seller'>(raw.trim().toLowerCase()) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
  return ok(parsed.value);
}

async function sellerExists(
  deps: SellerActivityDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<boolean> {
  const read = await deps.unitOfWork.run<boolean, never>(
    context.market,
    async () => ok((await deps.files.existingIds(context.market, [sellerId])).has(sellerId)),
    { readOnly: true },
  );
  return read.ok && read.value;
}

/**
 * The names of the people of `rows`, as an admin may see them: admins by display name, anyone
 * else absent. When identity cannot answer, nobody is named (the list still opens).
 */
async function namesOf(
  deps: SellerActivityDependencies,
  context: CallContext,
  rows: readonly SubjectActivityRow[],
): Promise<ReadonlyMap<string, ChangeActorLabel>> {
  const ids = [
    ...new Set(
      rows.flatMap((row) =>
        row.actorType === 'USER' && row.actorId !== null ? [row.actorId] : [],
      ),
    ),
  ];
  const names = new Map<string, ChangeActorLabel>();
  try {
    for (let start = 0; start < ids.length; start += NAME_BATCH) {
      const batch = await deps.actors.labelsOf(context, ids.slice(start, start + NAME_BATCH));
      for (const [id, label] of batch) names.set(id, label);
    }
  } catch {
    return new Map();
  }
  return names;
}

function itemOf(
  row: SubjectActivityRow,
  names: ReadonlyMap<string, ChangeActorLabel>,
): SellerActivityItem {
  let actor: SellerActivityItem['actor'];
  if (row.actorType === 'SYSTEM') actor = { kind: 'system', name: null };
  else if (row.actorType === 'ANONYMOUS') actor = { kind: 'sign-up', name: null };
  else {
    const label = row.actorId === null ? undefined : names.get(row.actorId);
    actor =
      label !== undefined && label.kind === 'member'
        ? { kind: 'staff', name: label.displayName }
        : { kind: 'person', name: null };
  }
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    actor,
    actingAs: row.actingAsId !== null,
    action: row.action,
    // Every row read is of a type of the tab, so it has an area.
    area: areaOf(row.targetType) ?? 'store',
    fields: row.fields,
  };
}

/** `numbersOf` of the controller turns `page` and `pageSize` into numbers (or -1). */
export async function listSellerActivity(
  deps: SellerActivityDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<SellerActivityPage, SellerActivityFailure>> {
  const seller = sellerOf(context, input);
  if (!seller.ok) return seller;
  const sellerId = seller.value;
  const fields: Fields = [];
  const key = unknownKey(input, LIST_KEYS);
  if (key !== null) fields.push({ path: key, code: 'unknown' });
  const named = await mayReadNamed(deps, context);
  const filter = filterOf(fields, sellerId, input, named);
  const sort = sortOf(fields, input);
  const query = parseListQuery(
    { paging: input.paging, page: input.page, pageSize: input.pageSize },
    {
      sorts: ['occurred'],
      defaultSort: 'occurred',
      defaultPageSize: SELLER_ACTIVITY_PAGE_SIZE,
      maxPageSize: SELLER_ACTIVITY_MAX_PAGE_SIZE,
      maxPage: MAX_PAGED_ROWS,
    },
  );
  if (!query.ok) fields.push(...query.error.fields);
  if (query.ok && (query.value.page - 1) * query.value.pageSize >= MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0 || !query.ok) return err({ code: 'validation.failed', fields });
  const { page, pageSize, paging } = query.value;
  const { market } = context;
  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly SubjectActivityRow[];
      readonly total: number | null;
      readonly counts: Readonly<Record<SellerActivityView, number>>;
    } | null,
    never
  >(
    market,
    async () => {
      if (!(await deps.files.existingIds(market, [sellerId])).has(sellerId)) return ok(null);
      const offset = (page - 1) * pageSize;
      const rows = await deps.activity.page(
        market,
        filter,
        sort,
        offset,
        paging === 'pages' ? pageSize : pageSize + 1,
      );
      const total = paging === 'pages' ? await deps.activity.count(market, filter) : null;
      const counts = {} as Record<SellerActivityView, number>;
      for (const view of SELLER_ACTIVITY_VIEWS) {
        counts[view] = await deps.activity.count(market, {
          ...scopeOf(sellerId, named),
          onlyTargetTypes: null,
          actorTypes: VIEW_ACTORS[view],
          actionText: null,
          from: null,
          to: null,
        });
      }
      return ok({ rows, total, counts });
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return err({ code: 'file.not-found' });
  const shown = listPage(read.value.rows, { page, pageSize, paging }, read.value.total);
  const names = await namesOf(deps, context, shown.items);
  return ok({
    items: shown.items.map((row) => itemOf(row, names)),
    total: shown.total,
    page,
    pageSize,
    paging,
    hasNext: shown.hasNext,
    counts: read.value.counts,
  });
}

const BASE_HEADERS = ['When', 'Who', 'Action', 'Fields changed'];
const COLUMN_HEADERS: Readonly<Record<SellerActivityExportColumn, string>> = {
  area: 'Area',
  'acting-as': 'Acting as the seller',
  'row-id': 'Row ID',
};
const AREA_WORDS: Readonly<Record<SellerActivityArea, string>> = {
  access: 'Access',
  store: 'Store',
  money: 'Money',
  delivery: 'Delivery',
  plan: 'Plan',
  'offer-review': 'Offer review',
  goals: 'Goals',
  catalogue: 'Catalogue and certificates',
  marketing: 'Marketing',
};
const ACTOR_WORDS: Readonly<Record<SellerActivityActorKind, string>> = {
  staff: 'Staff',
  person: 'Seller team or former staff',
  system: 'System',
  'sign-up': 'Sign-up link',
};

function cell(column: SellerActivityExportColumn, item: SellerActivityItem): ExportCell {
  switch (column) {
    case 'area':
      return AREA_WORDS[item.area];
    case 'acting-as':
      return item.actingAs ? 'Yes' : 'No';
    case 'row-id':
      return item.id;
  }
}

/**
 * The seller's Activity as a CSV or XLSX file: the chosen `ids` (at most 200; a row that is not
 * this seller's refuses the whole file) or what the selector keys match, at most 10,000, in the
 * list's sort. Who, action, fields and when only. The download is audited
 * (`sellers.seller-activity.exported`) before the file is built.
 */
export async function exportSellerActivity(
  deps: SellerActivityDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<ExportFile, SellerActivityExportFailure>> {
  const seller = sellerOf(context, input);
  if (!seller.ok) return seller;
  const sellerId = seller.value;
  const key = unknownKey(input, EXPORT_KEYS);
  if (key !== null) {
    return err({ code: 'validation.failed', fields: [{ path: key, code: 'unknown' }] });
  }
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, SELLER_ACTIVITY_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const { market } = context;
  if (!(await sellerExists(deps, context, sellerId))) return err({ code: 'file.not-found' });
  const named = await mayReadNamed(deps, context);
  const scope = scopeOf(sellerId, named);
  let ids: readonly string[];
  let selection: 'ids' | 'matching';
  if (input.ids !== undefined && input.ids !== '') {
    if (typeof input.ids !== 'string') {
      return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'type' }] });
    }
    const listed = parseExportIds(input.ids, SELLER_ACTIVITY_EXPORT_MAX_IDS, (part) => {
      const parsed = parseId<'AuditRow'>(part.trim().toLowerCase());
      return parsed.ok ? parsed.value : null;
    });
    if (!listed.ok) return listed;
    const wanted = listed.value;
    const found = await deps.unitOfWork.run<readonly SubjectActivityRow[], never>(
      market,
      async () => ok(await deps.activity.byIds(market, scope, wanted)),
      { readOnly: true },
    );
    if (!found.ok) return err({ code: 'file.not-found' });
    const have = new Set(found.value.map((row) => row.id));
    if (wanted.some((id) => !have.has(id))) {
      return err({ code: 'sellers.activity-row-not-found' });
    }
    ids = wanted;
    selection = 'ids';
  } else {
    const fields: Fields = [];
    const filter = filterOf(fields, sellerId, input, named);
    const sort = sortOf(fields, input);
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    const picked = await deps.unitOfWork.run<
      { readonly found: readonly string[]; readonly total: number },
      never
    >(
      market,
      async () => {
        const found = await deps.activity.ids(market, filter, sort, LIST_EXPORT_MAX_ROWS + 1);
        if (found.length <= LIST_EXPORT_MAX_ROWS) return ok({ found, total: found.length });
        return ok({ found, total: await deps.activity.count(market, filter) });
      },
      { readOnly: true },
    );
    if (!picked.ok) return err({ code: 'file.not-found' });
    const size = checkExportSize(picked.value.found.length, picked.value.total);
    if (!size.ok) return size;
    ids = picked.value.found;
    selection = 'matching';
  }
  // The record of who took the file, in its own unit before any row is written.
  const recorded = await deps.unitOfWork.run<true, never>(market, async () => {
    await deps.audit.record(
      context,
      SellerActivityExported.entry(sellerId, {
        after: { format: format.value, selection, rowCount: ids.length },
      }),
    );
    return ok(true);
  });
  if (!recorded.ok) return err({ code: 'file.not-found' });
  const chosen = columns.value;
  async function* rows(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    yield [[...BASE_HEADERS, ...chosen.map((column) => COLUMN_HEADERS[column])]];
    for (let start = 0; start < ids.length; start += EXPORT_CHUNK) {
      const chunk = ids.slice(start, start + EXPORT_CHUNK);
      const read = await deps.unitOfWork.run<readonly SubjectActivityRow[], never>(
        market,
        async () => {
          const found: SubjectActivityRow[] = [];
          for (let at = 0; at < chunk.length; at += MAX_SUBJECT_ACTIVITY_PAGE) {
            found.push(
              ...(await deps.activity.byIds(
                market,
                scope,
                chunk.slice(at, at + MAX_SUBJECT_ACTIVITY_PAGE),
              )),
            );
          }
          return ok(found);
        },
        { readOnly: true },
      );
      if (!read.ok) throw new Error('sellers.seller-activity-export: the read failed');
      const names = await namesOf(deps, context, read.value);
      const byId = new Map(read.value.map((row) => [row.id, itemOf(row, names)]));
      yield chunk.flatMap((id) => {
        const item = byId.get(id);
        if (item === undefined) return [];
        return [
          [
            item.occurredAt.toString(),
            item.actor.name ?? ACTOR_WORDS[item.actor.kind],
            AUDIT_ACTION_WORDS.get(item.action) ?? actionWords(item.action),
            item.fields.join(', '),
            ...chosen.map((column) => cell(column, item)),
          ],
        ];
      });
    }
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'seller-activity',
      sheetName: 'Activity',
      day: deps.clock.now().toString().slice(0, 10),
      groups: rows(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
