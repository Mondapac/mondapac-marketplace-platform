import { err, minorUnitExponent, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  MAX_PAGED_ROWS,
  heldKeys,
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
} from '../../../platform/list-export';
import {
  DISPLAY_STATUSES,
  budgetUseOf,
  displayStatusOf,
  type BudgetUse,
  type DisplayStatus,
} from '../domain/display-status';
import {
  CREATABLE_TYPES,
  FUNDINGS,
  isCreditType,
  type CreatableType,
  type FieldIssue,
  type Funding,
  type PausedBy,
  type PromotionRecord,
  taxAllowsType,
} from '../domain/promotion';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type {
  PromotionSearch,
  PromotionSort,
  StatusCriterion,
  UsageRecord,
} from './ports/promotion.repository';
import type { PromotionListDependencies, PromotionsDependencies } from './promotions-dependencies';
import { usageWithCredits } from './read-flow';

// The admin Promotions list as a super list (marketing plan PR 0.3): tabs with counts, a search,
// filters, a sort, page numbers or Previous and Next, a CSV or XLSX file, and the warning at 80%
// of a budget (R3). One route for the Viewer and the manager: without
// `promotions.promotion.manage` a row carries no money (`money: null`), a spent budget shows as
// Active, and the review tab, the money filters and the money columns of the file are refused.
// Everything here only reads.

export const PROMOTION_LIST_VIEWS = [
  'all',
  'active',
  'scheduled',
  'paused',
  'needs-review',
  'ended',
] as const;
export type PromotionListView = (typeof PROMOTION_LIST_VIEWS)[number];

const CRITERION: Readonly<Record<PromotionListView, StatusCriterion | null>> = {
  all: null,
  active: 'ACTIVE',
  scheduled: 'SCHEDULED',
  paused: 'PAUSED',
  'needs-review': 'NEEDS_REVIEW',
  ended: 'ENDED',
};

export const PROMOTION_LIST_SORTS = ['created', 'name', 'starts', 'ends', 'uses'] as const;
export type PromotionListSort = (typeof PROMOTION_LIST_SORTS)[number];

export const SORT: Readonly<Record<PromotionListSort, PromotionSort>> = {
  created: 'CREATED',
  name: 'NAME',
  starts: 'STARTS',
  ends: 'ENDS',
  uses: 'USES',
};

export const PROMOTION_OWNERS = ['PLATFORM', 'SELLER'] as const;
/** The budget filter: running promotions that have used 80% of their budget or more. */
export const PROMOTION_BUDGET_FILTERS = ['warning'] as const;

export const PROMOTION_EXPORT_COLUMNS = [
  'type',
  'created-by',
  'funding',
  'status',
  'runs',
  'uses',
  'budget',
  'created',
] as const;
export type PromotionExportColumn = (typeof PROMOTION_EXPORT_COLUMNS)[number];
/** What only a manager may ask of the file. */
const MONEY_COLUMNS: ReadonlySet<PromotionExportColumn> = new Set(['funding', 'budget']);

export const PROMOTION_LIST_PAGE_SIZE = 25;
export const PROMOTION_LIST_MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const PROMOTION_EXPORT_MAX_IDS = 200;
export const EXPORT_BATCH = 500;
const TEXT_MAX = 100;

export type PromotionListFailure =
  | PromotionsFailure
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

export type Query = Readonly<Record<string, unknown>>;

export interface PromotionSelector {
  readonly view: PromotionListView;
  readonly q: string | null;
  readonly types: readonly CreatableType[];
  readonly owner: (typeof PROMOTION_OWNERS)[number] | null;
  readonly funding: Funding | null;
  readonly status: DisplayStatus | null;
  readonly budget: (typeof PROMOTION_BUDGET_FILTERS)[number] | null;
}

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const PROMOTION_FILTER_KEYS = ['type', 'owner', 'funding', 'status', 'budget'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...PROMOTION_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

export const absent = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

/** A closed query: only these keys, each once (a repeated key arrives as an array). */
export function closedQuery(
  query: unknown,
  allowed: readonly string[],
  fields: FieldIssue[],
): Query {
  if (query === undefined) return {};
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    fields.push({ path: 'query', code: 'type' });
    return {};
  }
  for (const [key, value] of Object.entries(query).slice(0, 50)) {
    if (!allowed.includes(key)) {
      const path = Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�');
      fields.push({ path, code: 'unknown-field' });
    } else if (typeof value !== 'string') {
      fields.push({ path: key, code: 'type' });
    }
  }
  return query as Query;
}

/** The page numbers of a query string are text; the list contract reads whole numbers. */
export function numbered(query: Query): Query {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && value !== '') {
      out[key] = /^\d{1,4}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}

export function oneOf<T extends string>(
  query: Query,
  key: string,
  allowed: readonly T[],
  fields: FieldIssue[],
): T | null {
  if (absent(query[key])) return null;
  const found = allowed.find((candidate) => candidate === query[key]);
  if (found === undefined) fields.push({ path: key, code: 'value' });
  return found ?? null;
}

/** The search text: part of a name or the start of a code; at most 100 characters. */
export function readSearchText(query: Query, fields: FieldIssue[]): string | null {
  if (absent(query['q'])) return null;
  const text = String(query['q']).trim();
  if (Array.from(text).length > TEXT_MAX) fields.push({ path: 'q', code: 'length' });
  else if (/\p{Cc}/u.test(text)) fields.push({ path: 'q', code: 'format' });
  else return text === '' ? null : text;
  return null;
}

/** A filter with several values, comma-separated: each from the closed list, each once. */
export function someOf<T extends string>(
  query: Query,
  key: string,
  allowed: readonly T[],
  fields: FieldIssue[],
): readonly T[] {
  const found = new Set<T>();
  if (absent(query[key])) return [];
  for (const part of String(query[key]).split(',')) {
    const value = allowed.find((candidate) => candidate === part);
    if (value === undefined) {
      fields.push({ path: key, code: 'value' });
      break;
    }
    found.add(value);
  }
  return [...found];
}

/** The type filter: names from `allowed`, comma-separated, each once. */
export function readTypes(
  query: Query,
  allowed: readonly CreatableType[],
  fields: FieldIssue[],
): readonly CreatableType[] {
  return someOf(query, 'type', allowed, fields);
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readPromotionSelector(query: Query, fields: FieldIssue[]): PromotionSelector {
  return {
    view: oneOf(query, 'view', PROMOTION_LIST_VIEWS, fields) ?? 'all',
    q: readSearchText(query, fields),
    types: readTypes(query, CREATABLE_TYPES, fields),
    owner: oneOf(query, 'owner', PROMOTION_OWNERS, fields),
    funding: oneOf(query, 'funding', FUNDINGS, fields),
    status: oneOf(query, 'status', DISPLAY_STATUSES, fields),
    budget: oneOf(query, 'budget', PROMOTION_BUDGET_FILTERS, fields),
  };
}

/** Whether the selector asks for something only a manager may know. */
const asksForMoney = (selector: PromotionSelector): boolean =>
  selector.view === 'needs-review' ||
  selector.funding !== null ||
  selector.budget !== null ||
  selector.status === 'BUDGET_USED_UP';

export const defaultDirection = (sort: PromotionListSort): SortDirection =>
  sort === 'name' || sort === 'ends' ? 'asc' : 'desc';

export interface PromotionListMoney {
  readonly funding: Funding;
  readonly currency: string;
  readonly budgetMinor: bigint | null;
  readonly spentMinor: bigint;
  /** Null when the promotion has no budget. */
  readonly budgetUse: BudgetUse | null;
}

export interface PromotionListRow {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly code: string | null;
  readonly type: CreatableType;
  readonly status: DisplayStatus;
  readonly pausedBy: PausedBy | null;
  readonly testMode: boolean;
  /** Null: the platform's own promotion. */
  readonly seller: { readonly id: Id<'Seller'>; readonly storeName: string | null } | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly usesCount: number;
  readonly createdAt: Temporal.Instant;
  /** The entry of the review queue that waits for a decision; a manager's fact, else null. */
  readonly openReviewId: Id<'PromotionReview'> | null;
  /** Null for a caller without `promotions.promotion.manage`. */
  readonly money: PromotionListMoney | null;
}

export interface PromotionListPage extends ListPage<PromotionListRow> {
  readonly view: PromotionListView;
}

/** Whether the caller manages promotions; anything but a clear yes means no money. */
async function managesPromotions(
  deps: PromotionListDependencies,
  context: CallContext,
): Promise<boolean> {
  return (await heldKeys(context, { manage: deps.manageProbe })).has('manage');
}

/** The running promotions that have used 80% of their budget or more. Inside the read unit. */
export async function budgetWarningIds(
  deps: PromotionsDependencies,
  context: CallContext,
  now: Temporal.Instant,
  /** Only this seller's promotions, when given. */
  ownerSellerId?: Id<'Seller'>,
): Promise<readonly Id<'Promotion'>[]> {
  const ids: Id<'Promotion'>[] = [];
  for (const one of await deps.promotions.runningBudgets(context.market, now, ownerSellerId)) {
    // The spend of a wallet-credit promotion is the credits it has reserved or paid.
    const spent = isCreditType(one.type)
      ? await deps.credits.reservedTotal(context.market, one.id)
      : one.spentMinor;
    const use = budgetUseOf(one.budgetMinor, spent);
    if (use !== null && use.level !== 'ok') ids.push(one.id);
  }
  return ids;
}

type Window = Pick<PromotionSearch, 'sort' | 'descending' | 'offset' | 'limit'>;

/** The repository's search for a selector. Inside the read unit. */
async function searchOf(
  deps: PromotionsDependencies,
  context: CallContext,
  selector: PromotionSelector,
  manager: boolean,
  window: Window,
  now: Temporal.Instant,
): Promise<PromotionSearch> {
  return {
    text: selector.q,
    types: selector.types,
    owner: selector.owner,
    funding: selector.funding,
    criterion: CRITERION[selector.view],
    shown: selector.status,
    onlyIds: selector.budget === null ? null : await budgetWarningIds(deps, context, now),
    reviewPromotionIds: manager
      ? (await deps.reviews.openSummary(context.market)).promotionIds
      : [],
    hideBudget: !manager,
    ...window,
  };
}

type UnnamedRow = Omit<PromotionListRow, 'seller'> & { readonly sellerId: Id<'Seller'> | null };

function rowOf(
  record: PromotionRecord,
  usage: UsageRecord | undefined,
  openReviewId: Id<'PromotionReview'> | null,
  manager: boolean,
  now: Temporal.Instant,
): UnnamedRow {
  const spentMinor = usage?.spentMinor ?? 0n;
  const shown = displayStatusOf({ ...record, spentMinor }, now);
  return {
    id: record.id,
    name: record.name,
    code: record.code,
    type: record.type,
    status: !manager && shown === 'BUDGET_USED_UP' ? 'ACTIVE' : shown,
    pausedBy: record.pausedBy,
    testMode: record.testMode,
    sellerId: record.ownerSellerId,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    usesCount: usage?.usesCount ?? 0,
    createdAt: record.createdAt,
    openReviewId,
    money: manager
      ? {
          funding: record.funding,
          currency: record.currency,
          budgetMinor: record.budgetMinor,
          spentMinor,
          budgetUse: budgetUseOf(record.budgetMinor, spentMinor),
        }
      : null,
  };
}

/** The rows of the records with their use. Inside the read unit. */
async function rowsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  records: readonly PromotionRecord[],
  manager: boolean,
  now: Temporal.Instant,
): Promise<UnnamedRow[]> {
  const usage = await usageWithCredits(
    deps,
    context,
    records,
    await deps.promotions.usageOf(
      context.market,
      records.map((record) => record.id),
    ),
  );
  const open = manager
    ? await deps.reviews.openOf(
        context.market,
        records.map((record) => record.id),
      )
    : null;
  return records.map((record) =>
    rowOf(record, usage.get(record.id), open?.get(record.id) ?? null, manager, now),
  );
}

/** The rows with their sellers' store names; a name that cannot be read is null, never a refusal. */
async function named(
  deps: PromotionListDependencies,
  context: CallContext,
  rows: readonly UnnamedRow[],
): Promise<PromotionListRow[]> {
  const ids = [...new Set(rows.flatMap((row) => (row.sellerId === null ? [] : [row.sellerId])))];
  const names = ids.length === 0 ? null : await deps.sellerNames.storeNames(context, ids);
  return rows.map(({ sellerId, ...row }) => ({
    ...row,
    seller:
      sellerId === null
        ? null
        : {
            id: sellerId,
            storeName:
              names === null || names === 'unavailable' ? null : (names.get(sellerId) ?? null),
          },
  }));
}

export const invalid = (fields: readonly FieldIssue[]) =>
  err({ code: 'validation.failed', fields: fields.slice(0, 10) } as const);

/** Who asks, whether promotions are on, and whether the caller may see money. */
async function opened(
  deps: PromotionListDependencies,
  context: CallContext,
): Promise<Result<{ readonly manager: boolean; readonly testMode: boolean }, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return ok({
    manager: await managesPromotions(deps, context),
    testMode: CREATABLE_TYPES.every((type) => !taxAllowsType(switched.value.rules, type)),
  });
}

/** One tab and page of the promotions of the Market, in the list query contract. */
export async function listPromotionPage(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PromotionListPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { manager } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readPromotionSelector(query, fields);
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
  if (!manager && asksForMoney(selector)) return err({ code: 'access.denied' });

  const { sort, direction, page, pageSize, paging } = paged.value;
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly UnnamedRow[]; readonly total: number },
    PromotionsFailure
  >(
    context.market,
    async () => {
      const now = deps.clock.now();
      const search = await searchOf(
        deps,
        context,
        selector,
        manager,
        {
          sort: SORT[sort],
          descending: direction === 'desc',
          offset: (page - 1) * pageSize,
          // One more row than the page tells Previous and Next whether there is a next one.
          limit: paging === 'pages' ? pageSize : pageSize + 1,
        },
        now,
      );
      const found = await deps.promotions.search(context.market, search, now);
      return ok({
        rows: await rowsOf(deps, context, found.records, manager, now),
        total: found.total,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = await named(deps, context, read.value.rows);
  return ok({
    ...listPage(rows, paged.value, paging === 'pages' ? read.value.total : null),
    view: selector.view,
  });
}

export interface PromotionListCounts {
  readonly counts: Readonly<Partial<Record<PromotionListView, number>>>;
  /**
   * Running promotions of the whole Market that have used 80% of their budget or more, whatever
   * the filters; null for a caller without `promotions.promotion.manage`.
   */
  readonly budgetWarnings: number | null;
  /** The platform pays for nothing yet: its promotions run in test mode in this Market. */
  readonly testMode: boolean;
}

/** How many promotions each tab holds under the same search and filters. */
export async function countPromotionList(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PromotionListCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { manager } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readPromotionSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  if (!manager && asksForMoney(selector)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<PromotionListCounts, PromotionsFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const window: Window = { sort: 'CREATED', descending: true, offset: 0, limit: 1 };
      const search = await searchOf(deps, context, selector, manager, window, now);
      const counted = await deps.promotions.countByCriterion(context.market, search, now);
      const views = PROMOTION_LIST_VIEWS.filter((view) => manager || view !== 'needs-review');
      return ok({
        counts: Object.fromEntries(
          views.map((view) => [view, counted.get(CRITERION[view] ?? 'ALL') ?? 0]),
        ),
        budgetWarnings: manager ? (await budgetWarningIds(deps, context, now)).length : null,
        testMode: open.value.testMode,
      });
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<PromotionExportColumn, readonly string[]>> = {
  type: ['Type'],
  'created-by': ['Created by', 'Seller ID'],
  funding: ['Funding'],
  status: ['Status', 'Paused by', 'Test mode'],
  runs: ['Starts (UTC)', 'Ends (UTC)'],
  uses: ['Uses'],
  budget: ['Budget', 'Budget used', 'Budget used (%)', 'Currency'],
  created: ['Created (UTC)'],
};
export const TYPE_LABELS: Readonly<Record<CreatableType, string>> = {
  SELLER_SALE: 'Sale',
  CART_DISCOUNT: 'Cart discount',
  CART_CODE: 'Discount code',
  FREE_SHIPPING: 'Free delivery',
  CO_FUNDED_CAMPAIGN: 'Shared campaign',
  TIERED_CART: 'Spend more, save more',
  BUY_X_GET_Y: 'Buy X get Y',
  MULTI_BUY: 'Multi-buy',
  BUNDLE: 'Bundle',
  FLASH_SALE: 'Flash sale',
  BATCH_CODE: 'Single-use codes',
  CUSTOMER_GROUP: 'Customer group',
  STORE_FOLLOWER: 'Store followers',
  REFERRAL: 'Referral',
  CASHBACK: 'Cashback',
  GIFT_WITH_PURCHASE: 'Gift with purchase',
};
const FUNDING_LABELS: Readonly<Record<Funding, string>> = {
  PLATFORM: 'Platform',
  SELLER: 'Seller',
  CO_FUNDED: 'Shared',
};
export const STATUS_LABELS: Readonly<Record<DisplayStatus, string>> = {
  ACTIVE: 'Active',
  SCHEDULED: 'Scheduled',
  PAUSED: 'Paused',
  PENDING_APPROVAL: 'Waiting for approval',
  REJECTED: 'Rejected',
  ENDED: 'Ended',
  BUDGET_USED_UP: 'Budget used up',
};

/** An amount as a plain decimal text in its currency's digits (1050 AUD is `10.50`). */
export function amountCell(amount: bigint | null, currency: string): ExportCell {
  if (amount === null) return null;
  const exponent = minorUnitExponent(currency);
  const digits = amount.toString().padStart(exponent + 1, '0');
  return exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

function cellsOf(column: PromotionExportColumn, row: PromotionListRow): readonly ExportCell[] {
  switch (column) {
    case 'type':
      return [TYPE_LABELS[row.type]];
    case 'created-by':
      return row.seller === null
        ? ['Platform', null]
        : [row.seller.storeName ?? 'Seller', row.seller.id];
    case 'funding':
      return [row.money === null ? null : FUNDING_LABELS[row.money.funding]];
    case 'status':
      return [
        STATUS_LABELS[row.status],
        row.status !== 'PAUSED' || row.pausedBy === null
          ? null
          : row.pausedBy === 'ADMIN'
            ? 'Admin'
            : 'Seller',
        row.testMode ? 'Yes' : 'No',
      ];
    case 'runs':
      return [row.startsAt.toString(), row.endsAt?.toString() ?? null];
    case 'uses':
      return [row.usesCount];
    case 'budget':
      return row.money === null || row.money.budgetMinor === null
        ? [null, null, null, null]
        : [
            amountCell(row.money.budgetMinor, row.money.currency),
            amountCell(row.money.spentMinor, row.money.currency),
            row.money.budgetUse?.percent ?? null,
            row.money.currency,
          ];
    case 'created':
      return [row.createdAt.toString()];
  }
}

export async function* inBatches(
  header: readonly ExportCell[],
  rows: readonly (readonly ExportCell[])[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield await Promise.resolve([header]);
  for (let at = 0; at < rows.length; at += EXPORT_BATCH) yield rows.slice(at, at + EXPORT_BATCH);
}

/**
 * The promotions of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is
 * not a promotion of the Market refuses the whole file as not found) or what the tab, search and
 * filters match, in the list's sort. The id, name and code are always there; `columns` adds the
 * rest, and the money columns only for a manager.
 */
export async function exportPromotionList(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { manager } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, EXPORT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], PROMOTION_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readPromotionSelector(query, fields);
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
  if (
    !manager &&
    (asksForMoney(selector) || columns.value.some((column) => MONEY_COLUMNS.has(column)))
  ) {
    return err({ code: 'access.denied' });
  }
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
  const read = await deps.unitOfWork.run<readonly UnnamedRow[], PromotionListFailure>(
    context.market,
    async () => {
      const window: Window = {
        sort: SORT[paged.value.sort],
        descending: paged.value.direction === 'desc',
        offset: 0,
        limit: EXPORT_BATCH,
      };
      const everything = chosen === null ? selector : readPromotionSelector({}, []);
      const base = await searchOf(deps, context, everything, manager, window, now);
      const search = chosen === null ? base : { ...base, onlyIds: chosen };
      const rows: UnnamedRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const page = await deps.promotions.search(context.market, { ...search, offset }, now);
        if (offset === 0) {
          const size = checkExportSize(page.total, page.total);
          if (!size.ok) return size;
          if (chosen !== null && page.total !== chosen.length) {
            return err({ code: 'promotions.not-found' });
          }
        }
        rows.push(...(await rowsOf(deps, context, page.records, manager, now)));
        if (page.records.length < EXPORT_BATCH) return ok(rows);
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = await named(deps, context, read.value);
  const header = [
    'Promotion ID',
    'Name',
    'Code',
    ...columns.value.flatMap((column) => HEADERS[column]),
  ];
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'promotions',
      sheetName: 'Promotions',
      day: now.toString().slice(0, 10),
      groups: inBatches(
        header,
        rows.map((row) => [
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
