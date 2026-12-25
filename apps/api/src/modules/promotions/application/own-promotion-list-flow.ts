import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  type ListPage,
} from '../../../platform/list-query';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  DISPLAY_STATUSES,
  budgetUseOf,
  displayStatusOf,
  type BudgetUse,
  type DisplayStatus,
} from '../domain/display-status';
import {
  SELLER_TYPES,
  type CreatableType,
  type FieldIssue,
  type PausedBy,
  type SegmentKind,
  type PromotionRecord,
} from '../domain/promotion';
import type { PackDate } from '../domain/pack-date';
import { sellerCaller } from './caller';
import { activeSettings } from './market-switch';
import type { PromotionSearch, StatusCriterion, UsageRecord } from './ports/promotion.repository';
import {
  EXPORT_BATCH,
  PROMOTION_BUDGET_FILTERS,
  PROMOTION_EXPORT_MAX_IDS,
  PROMOTION_LIST_MAX_PAGE_SIZE,
  PROMOTION_LIST_PAGE_SIZE,
  PROMOTION_LIST_SORTS,
  SORT,
  STATUS_LABELS,
  TYPE_LABELS,
  absent,
  amountCell,
  budgetWarningIds,
  closedQuery,
  defaultDirection,
  inBatches,
  invalid,
  numbered,
  oneOf,
  readSearchText,
  readTypes,
  type PromotionListFailure,
  type Query,
} from './promotion-list-flow';
import type { PromotionsDependencies } from './promotions-dependencies';
import { usageWithCredits } from './read-flow';

// A seller's own promotions as a super list (marketing plan PR 0.6): the admin list's contract
// with the seller's own tabs and filters. The seller comes from the session and is part of every
// search, count, warning and file, so nothing here can name another seller's promotion. A
// seller-funded promotion's budget and spend are the seller's own money, so every row has them.
// Everything here only reads.

export const OWN_PROMOTION_VIEWS = [
  'all',
  'active',
  'scheduled',
  'paused',
  'waiting',
  'ended',
] as const;
export type OwnPromotionListView = (typeof OWN_PROMOTION_VIEWS)[number];

const CRITERION: Readonly<Record<OwnPromotionListView, StatusCriterion | null>> = {
  all: null,
  active: 'ACTIVE',
  scheduled: 'SCHEDULED',
  paused: 'PAUSED',
  waiting: 'PENDING_APPROVAL',
  ended: 'ENDED',
};

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const OWN_PROMOTION_FILTER_KEYS = ['type', 'status', 'budget'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...OWN_PROMOTION_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

export const OWN_PROMOTION_EXPORT_COLUMNS = [
  'type',
  'status',
  'runs',
  'uses',
  'budget',
  'created',
] as const;
export type OwnPromotionExportColumn = (typeof OWN_PROMOTION_EXPORT_COLUMNS)[number];

export interface OwnPromotionSelector {
  readonly view: OwnPromotionListView;
  readonly q: string | null;
  readonly types: readonly CreatableType[];
  readonly status: DisplayStatus | null;
  readonly budget: (typeof PROMOTION_BUDGET_FILTERS)[number] | null;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readOwnPromotionSelector(query: Query, fields: FieldIssue[]): OwnPromotionSelector {
  return {
    view: oneOf(query, 'view', OWN_PROMOTION_VIEWS, fields) ?? 'all',
    q: readSearchText(query, fields),
    types: readTypes(query, SELLER_TYPES, fields),
    status: oneOf(query, 'status', DISPLAY_STATUSES, fields),
    budget: oneOf(query, 'budget', PROMOTION_BUDGET_FILTERS, fields),
  };
}

export interface OwnPromotionListRow {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly code: string | null;
  readonly type: CreatableType;
  /** Which customers a CUSTOMER_GROUP or CASHBACK is for; null for any other type. */
  readonly segmentKind: SegmentKind | null;
  /** The date on the pack of a near-expiry sale. */
  readonly packDate: PackDate | null;
  readonly status: DisplayStatus;
  readonly pausedBy: PausedBy | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly usesCount: number;
  readonly createdAt: Temporal.Instant;
  readonly currency: string;
  readonly budgetMinor: bigint | null;
  readonly spentMinor: bigint;
  /** Null when the promotion has no budget. */
  readonly budgetUse: BudgetUse | null;
}

export interface OwnPromotionListPage extends ListPage<OwnPromotionListRow> {
  readonly view: OwnPromotionListView;
}

export interface OwnPromotionListCounts {
  readonly counts: Readonly<Record<OwnPromotionListView, number>>;
  /** The seller's running promotions that have used 80% of their budget or more, whatever the filters. */
  readonly budgetWarnings: number;
}

type Window = Pick<PromotionSearch, 'sort' | 'descending' | 'offset' | 'limit'>;

/** The repository's search for a selector, always of this seller. Inside the read unit. */
async function searchOf(
  deps: PromotionsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  selector: OwnPromotionSelector,
  window: Window,
  now: Temporal.Instant,
): Promise<PromotionSearch> {
  return {
    text: selector.q,
    types: selector.types,
    owner: 'SELLER',
    ownerSellerId: sellerId,
    funding: null,
    criterion: CRITERION[selector.view],
    shown: selector.status,
    onlyIds: selector.budget === null ? null : await budgetWarningIds(deps, context, now, sellerId),
    // The review queue is the admin's; the seller sees the promotions that wait for approval.
    reviewPromotionIds: [],
    hideBudget: false,
    ...window,
  };
}

function rowOf(
  record: PromotionRecord,
  usage: UsageRecord | undefined,
  now: Temporal.Instant,
): OwnPromotionListRow {
  const spentMinor = usage?.spentMinor ?? 0n;
  return {
    id: record.id,
    name: record.name,
    code: record.code,
    type: record.type,
    segmentKind: record.segmentKind,
    packDate: record.packDate,
    status: displayStatusOf({ ...record, spentMinor }, now),
    pausedBy: record.pausedBy,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    usesCount: usage?.usesCount ?? 0,
    createdAt: record.createdAt,
    currency: record.currency,
    budgetMinor: record.budgetMinor,
    spentMinor,
    budgetUse: budgetUseOf(record.budgetMinor, spentMinor),
  };
}

/** The rows of the records with their use. Inside the read unit. */
async function rowsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  records: readonly PromotionRecord[],
  now: Temporal.Instant,
): Promise<OwnPromotionListRow[]> {
  const usage = await usageWithCredits(
    deps,
    context,
    records,
    await deps.promotions.usageOf(
      context.market,
      records.map((record) => record.id),
    ),
  );
  return records.map((record) => rowOf(record, usage.get(record.id), now));
}

/** The seller of the session, while promotions are on. */
async function opened(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<Id<'Seller'>, PromotionListFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  return switched.ok ? ok(seller.sellerId) : switched;
}

/** One tab and page of the seller's own promotions, in the list query contract. */
export async function listOwnPromotionPage(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<OwnPromotionListPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readOwnPromotionSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    sorts: PROMOTION_LIST_SORTS,
    defaultSort: 'created',
    defaultDirection,
    defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
    maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / PROMOTION_LIST_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);

  const { sort, direction, page, pageSize, paging } = paged.value;
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly OwnPromotionListRow[]; readonly total: number },
    PromotionListFailure
  >(
    context.market,
    async () => {
      const now = deps.clock.now();
      const window: Window = {
        sort: SORT[sort],
        descending: direction === 'desc',
        offset: (page - 1) * pageSize,
        // One more row than the page tells Previous and Next whether there is a next one.
        limit: paging === 'pages' ? pageSize : pageSize + 1,
      };
      const search = await searchOf(deps, context, open.value, selector, window, now);
      const found = await deps.promotions.search(context.market, search, now);
      return ok({ rows: await rowsOf(deps, context, found.records, now), total: found.total });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok({
    ...listPage(read.value.rows, paged.value, paging === 'pages' ? read.value.total : null),
    view: selector.view,
  });
}

/** How many of the seller's promotions each tab holds under the same search and filters. */
export async function countOwnPromotionList(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<OwnPromotionListCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readOwnPromotionSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  return deps.unitOfWork.run<OwnPromotionListCounts, PromotionListFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const window: Window = { sort: 'CREATED', descending: true, offset: 0, limit: 1 };
      const search = await searchOf(deps, context, open.value, selector, window, now);
      const counted = await deps.promotions.countByCriterion(context.market, search, now);
      return ok({
        counts: Object.fromEntries(
          OWN_PROMOTION_VIEWS.map((view) => [view, counted.get(CRITERION[view] ?? 'ALL') ?? 0]),
        ) as Record<OwnPromotionListView, number>,
        budgetWarnings: (await budgetWarningIds(deps, context, now, open.value)).length,
      });
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<OwnPromotionExportColumn, readonly string[]>> = {
  type: ['Type'],
  status: ['Status', 'Paused by'],
  runs: ['Starts (UTC)', 'Ends (UTC)'],
  uses: ['Uses'],
  budget: ['Budget', 'Discount given', 'Budget used (%)', 'Currency'],
  created: ['Created (UTC)'],
};

function cellsOf(column: OwnPromotionExportColumn, row: OwnPromotionListRow): ExportCell[] {
  switch (column) {
    case 'type':
      return [TYPE_LABELS[row.type]];
    case 'status':
      return [
        STATUS_LABELS[row.status],
        row.status !== 'PAUSED' || row.pausedBy === null
          ? null
          : row.pausedBy === 'ADMIN'
            ? 'Mondapac'
            : 'You',
      ];
    case 'runs':
      return [row.startsAt.toString(), row.endsAt?.toString() ?? null];
    case 'uses':
      return [row.usesCount];
    case 'budget':
      return [
        amountCell(row.budgetMinor, row.currency),
        amountCell(row.spentMinor, row.currency),
        row.budgetUse?.percent ?? null,
        row.currency,
      ];
    case 'created':
      return [row.createdAt.toString()];
  }
}

/**
 * The seller's promotions as a CSV or XLSX file: the chosen `ids` (at most 200; one that is not
 * the seller's own refuses the whole file as not found) or what the tab, search and filters match,
 * in the list's sort. The id, name and code are always there; `columns` adds the rest.
 */
export async function exportOwnPromotionList(
  deps: PromotionsDependencies & { readonly sheetWriter: SheetWriter },
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, EXPORT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], OWN_PROMOTION_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readOwnPromotionSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    {
      sorts: PROMOTION_LIST_SORTS,
      defaultSort: 'created',
      defaultDirection,
      defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
      maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  let chosen: readonly Id<'Promotion'>[] | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), PROMOTION_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'Promotion'>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!listed.ok) return listed;
    chosen = listed.value;
  }

  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly OwnPromotionListRow[], PromotionListFailure>(
    context.market,
    async () => {
      const window: Window = {
        sort: SORT[paged.value.sort],
        descending: paged.value.direction === 'desc',
        offset: 0,
        limit: EXPORT_BATCH,
      };
      const everything = chosen === null ? selector : readOwnPromotionSelector({}, []);
      const base = await searchOf(deps, context, open.value, everything, window, now);
      const search = chosen === null ? base : { ...base, onlyIds: chosen };
      const rows: OwnPromotionListRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const page = await deps.promotions.search(context.market, { ...search, offset }, now);
        if (offset === 0) {
          const size = checkExportSize(page.total, page.total);
          if (!size.ok) return size;
          if (chosen !== null && page.total !== chosen.length) {
            return err({ code: 'promotions.not-found' });
          }
        }
        rows.push(...(await rowsOf(deps, context, page.records, now)));
        if (page.records.length < EXPORT_BATCH) return ok(rows);
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'discounts',
      sheetName: 'Discounts',
      day: now.toString().slice(0, 10),
      groups: inBatches(
        ['Discount ID', 'Name', 'Code', ...columns.value.flatMap((column) => HEADERS[column])],
        read.value.map((row) => [
          row.id,
          row.name,
          row.code,
          ...columns.value.flatMap((column) => cellsOf(column, row)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
