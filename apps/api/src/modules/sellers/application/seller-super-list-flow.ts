import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  heldKeys,
  listPage,
  listQueryInvalid,
  pageWindow,
  parseListQuery,
  rowActions,
  MAX_PAGED_ROWS,
  type ListPage,
  type ListQuery,
  type ListQueryFailure,
  type PermissionProbe,
  type RowActionRule,
} from '../../../platform/list-query';
import { SELLER_ACCESS_VIEW } from '../../identity';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../contracts/permissions';
import {
  AREA_CODE,
  isStateTab,
  LIST_KINDS,
  LIST_TABS,
  parseListSearch,
  SEARCH_CAP,
  STATE_TABS,
  type FileTab,
  type ListKind,
  type ListSearch,
  type ListTab,
  type StateTab,
} from '../domain/seller-list';
import {
  orderProblem,
  queueDirectionOf,
  SELLER_LIST_EXPORT_COLUMNS,
  SELLER_LIST_SORT_KEYS,
  STATE_TAB_CALL_SIZE,
  STATE_TAB_MAX_CALLS,
  STATE_TAB_MAX_ROWS,
  type SellerListExportColumn,
  type SellerListOrder,
  type SellerListRowAction,
  type SellerListSortKey,
} from '../domain/seller-super-list';
import type { OwnCommissionRates } from './ports/own-commission-rates';
import {
  compareTaxChecks,
  isTaxCheckOverdue,
  matchesTaxCheckFilter,
  TAX_CHECK_FILTERS,
  type OpenTaxCheck,
  type TaxCheckFilter,
  type TaxCheckProblem,
} from '../domain/tax-check';
import type { SellerAccountDirectory } from './ports/seller-account-directory';
import type { ListCounts, ListedSeller, ListPageQuery } from './ports/seller-list.repository';
import type { EditedNamesByArea } from './ports/service-area-names.repository';
import type { TaxCheckReader } from './ports/tax-check.reader';
import {
  decorateListRows,
  ListLog,
  listAreasOf,
  listIdentityFailed,
  stateTabCounts,
  type SellerListDependencies,
  type SellerListRow,
  type StateTabCounts,
} from './use-cases/list.use-case';

// The admin Sellers list as a super list (phase 3, list 15; CLAUDE.md rule 14) and its export.
// The seven tabs of the older list (sellers design 7.8): four read from `sellers`' own rows
// with SQL paging (OFFSET) and a total, three paged by `identity`'s access state, which the list walks
// (at most 20 calls of 100) to reach a page. A read: nothing here acts on a seller. The one row
// action is Open (the seller's file); approve and reject stay on the review page.
//
// Privacy (sellers design 7.8; Hassan M4): clear fields only, no business name, phone, address or
// number. The status and the owner's name and email come from `identity` only for a caller that
// holds `identity.seller-access.view` (asked through the status probe). No log line holds the
// search term, a store name, a name or an email. The open tax check of a row and the filter on it need
// `sellers.tax-registration.view` (tax section PR 1.2).

export interface SellerSuperListDependencies extends Omit<SellerListDependencies, 'authorisation'> {
  /** Answers `ok` when the caller holds `identity.seller-access.view` (fails closed). */
  readonly statusProbe: PermissionProbe;
  /** The own commission rates (ADR-0077); commission-payouts checks its own permission. */
  readonly ownRates: OwnCommissionRates;
  /** Answers `ok` when the caller holds `sellers.tax-registration.view` (fails closed). */
  readonly taxCheckProbe: PermissionProbe;
  readonly taxChecks: TaxCheckReader;
  readonly sheetWriter: SheetWriter;
}

export const SELLER_SUPER_LIST_DEFAULT_PAGE_SIZE = 25;
export const SELLER_SUPER_LIST_MAX_PAGE_SIZE = 100;
export const SELLER_EXPORT_MAX_IDS = 200;
/** The rows an export reads at a time (and the `identity` batch of their status). */
const EXPORT_CHUNK = 100;

const ACTIVITY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SELECTOR_KEYS = [
  'view',
  'kind',
  'outsideArea',
  'areaCode',
  'activityId',
  'ownRate',
  'taxCheck',
  'q',
] as const;
const LIST_KEYS = new Set<string>([
  ...SELECTOR_KEYS,
  'ids',
  'sort',
  'direction',
  'page',
  'pageSize',
  'paging',
]);
const EXPORT_KEYS = new Set<string>([
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'format',
  'columns',
  'ids',
]);

const STATUS_KEY = SELLER_ACCESS_VIEW.key;
const TAX_CHECK_KEY = SELLERS_TAX_REGISTRATION_VIEW.key;
const ROW_RULES: readonly RowActionRule<SellerListRow>[] = [{ id: 'open', permission: null }];

/** The request is the raw JSON body: a closed record, checked here. */
export type SellerSuperListInput = unknown;

export type SellerSuperListFailure =
  | ListQueryFailure
  | { readonly code: 'access.denied' }
  | { readonly code: 'search.too-broad' }
  | { readonly code: 'sellers.unavailable' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

/** Both answers about the tax registration of a seller the business register contradicts. */
export interface SellerListTaxCheck {
  readonly problem: TaxCheckProblem;
  readonly registered: boolean | null;
  readonly registerSays: boolean | null;
  readonly since: string;
  readonly settleBy: string | null;
  /** `settleBy` has passed, on the server clock. */
  readonly overdue: boolean;
}

export interface SellerSuperListRow extends SellerListRow {
  /** The commission rate of its own in force now, in basis points; null on the general rate, and unless `ownRates` is `shown`. */
  readonly ownRateBps: number | null;
  /** Null without an open check, and for a caller without `sellers.tax-registration.view`. */
  readonly taxCheck: SellerListTaxCheck | null;
  readonly actions: readonly SellerListRowAction[];
}

export interface SellerSuperListPage extends ListPage<SellerSuperListRow> {
  readonly tab: ListTab;
  readonly counts: ListCounts;
  /** The counts of the identity state tabs; null when the caller may not see states. */
  readonly stateCounts: StateTabCounts | null;
  /** Every area of the Market, for the area filter. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  /** True when the health of this page could not be read (every row's `health` is then null). */
  readonly healthUnavailable: boolean;
  /**
   * Whether the rows carry the own commission rates: `hidden` when the caller may not see them
   * (`commission-payouts.settlement.view`), `unavailable` when they could not be read.
   */
  readonly ownRates: 'shown' | 'hidden' | 'unavailable';
}

/**
 * A list or an export limited to sellers another module worked out (the seller map's filters, seller
 * map PR 4). Only the tab `all` takes it; its other filters, its search and its `ids` narrow it further.
 */
export interface SellerListLimit {
  readonly sellerIds: ReadonlySet<Id<'Seller'>>;
  /**
   * Writes who reads how many names, in the unit that reads them and before any is answered; when it
   * fails nothing is answered. Null when the read needs no record.
   */
  readonly recordRead: ((names: number) => Promise<void>) | null;
}

interface Selector {
  readonly tab: ListTab;
  readonly kind: ListKind | null;
  readonly outsideArea: boolean;
  readonly areaCode: string | null;
  /** A business activity id, `none`, or null for no filter. */
  readonly activityId: string | null;
  /** Only sellers with a commission rate of their own in force now. */
  readonly ownRate: boolean;
  readonly taxCheck: TaxCheckFilter | null;
  readonly search: ListSearch | null;
}

const logger = new Logger('SellerSuperList');
const log = new ListLog(logger, 'sellers.seller-list');

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function recordOf(
  input: unknown,
  allowed: ReadonlySet<string>,
): Result<Readonly<Record<string, unknown>>, ListQueryFailure> {
  const record = input === undefined || input === null ? {} : input;
  if (!isRecord(record)) return listQueryInvalid('', 'type');
  const stray = Object.keys(record).find((key) => !allowed.has(key));
  // The name of a stray key is the caller's text: it is not echoed.
  if (stray !== undefined) return listQueryInvalid('', 'unknown-field');
  return ok(record);
}

function parseSelector(
  record: Readonly<Record<string, unknown>>,
): Result<Selector, ListQueryFailure> {
  let tab: ListTab = 'all';
  if (!absent(record['view'])) {
    const found = LIST_TABS.find((candidate) => candidate === record['view']);
    if (found === undefined) return listQueryInvalid('view', 'value');
    tab = found;
  }
  let kind: ListKind | null = null;
  if (!absent(record['kind'])) {
    const found = LIST_KINDS.find((candidate) => candidate === record['kind']);
    if (found === undefined) return listQueryInvalid('kind', 'value');
    if (tab !== 'awaiting-review') return listQueryInvalid('kind', 'tab');
    kind = found;
  }
  let outsideArea = false;
  const outside = record['outsideArea'];
  if (!absent(outside) && outside !== false && outside !== 'false') {
    if (outside !== true && outside !== 'true') return listQueryInvalid('outsideArea', 'value');
    if (tab !== 'incomplete') return listQueryInvalid('outsideArea', 'tab');
    outsideArea = true;
  }
  let areaCode: string | null = null;
  if (!absent(record['areaCode'])) {
    const value = record['areaCode'];
    if (typeof value !== 'string' || !AREA_CODE.test(value)) {
      return listQueryInvalid('areaCode', 'format');
    }
    if (isStateTab(tab)) return listQueryInvalid('areaCode', 'tab');
    areaCode = value;
  }
  let activityId: string | null = null;
  if (!absent(record['activityId'])) {
    const value = record['activityId'];
    if (typeof value !== 'string' || !(value === 'none' || ACTIVITY_ID.test(value))) {
      return listQueryInvalid('activityId', 'format');
    }
    if (isStateTab(tab)) return listQueryInvalid('activityId', 'tab');
    activityId = value;
  }
  let ownRate = false;
  const own = record['ownRate'];
  if (!absent(own) && own !== false && own !== 'false') {
    if (own !== true && own !== 'true') return listQueryInvalid('ownRate', 'value');
    if (isStateTab(tab)) return listQueryInvalid('ownRate', 'tab');
    ownRate = true;
  }
  let taxCheck: TaxCheckFilter | null = null;
  if (!absent(record['taxCheck'])) {
    const found = TAX_CHECK_FILTERS.find((candidate) => candidate === record['taxCheck']);
    if (found === undefined) return listQueryInvalid('taxCheck', 'value');
    if (tab !== 'all') return listQueryInvalid('taxCheck', 'tab');
    taxCheck = found;
  }
  let search: ListSearch | null = null;
  if (!absent(record['q'])) {
    const parsed = parseListSearch(record['q']);
    if (parsed.problem !== null) return listQueryInvalid('q', parsed.problem);
    if (parsed.search !== null && isStateTab(tab)) return listQueryInvalid('q', 'tab');
    search = parsed.search;
  }
  return ok({ tab, kind, outsideArea, areaCode, activityId, ownRate, taxCheck, search });
}

function parseQuery(
  record: Readonly<Record<string, unknown>>,
  { tab, taxCheck }: Pick<Selector, 'tab' | 'taxCheck'>,
): Result<ListQuery<SellerListSortKey>, ListQueryFailure> {
  const query = parseListQuery<SellerListSortKey>(record, {
    sorts: SELLER_LIST_SORT_KEYS,
    defaultSort: 'queue',
    defaultDirection: (sort) => (sort === 'queue' ? queueDirectionOf(tab) : 'asc'),
    defaultPageSize: SELLER_SUPER_LIST_DEFAULT_PAGE_SIZE,
    maxPageSize: SELLER_SUPER_LIST_MAX_PAGE_SIZE,
    maxPage: MAX_PAGED_ROWS,
  });
  if (!query.ok) return query;
  const problem = orderProblem(tab, { key: query.value.sort, direction: query.value.direction });
  if (problem !== null) return listQueryInvalid(problem, 'tab');
  if (query.value.sort === 'tax-due' && taxCheck === null) {
    return listQueryInvalid('sort', 'needs-tax-check');
  }
  return query;
}

/**
 * The sellers a list request names itself (a picker that shows its picks by name), or null without
 * `ids`. They stand in place of every filter; an id with no file in the Market is left out.
 */
function parseNamedIds(
  record: Readonly<Record<string, unknown>>,
  tab: ListTab,
): Result<readonly Id<'Seller'>[] | null, SellerSuperListFailure> {
  const raw = record['ids'];
  if (absent(raw)) return ok(null);
  if (typeof raw !== 'string') return listQueryInvalid('ids', 'type');
  if (tab !== 'all') return listQueryInvalid('ids', 'tab');
  const clash = SELECTOR_KEYS.find((key) => key !== 'view' && !absent(record[key]));
  if (clash !== undefined) return listQueryInvalid(clash, 'with-ids');
  return parseSellerIds(raw, SELLER_SUPER_LIST_MAX_PAGE_SIZE);
}

const parseSellerIds = (raw: string, max: number) =>
  parseExportIds(raw, max, (part) => {
    const parsed = parseId<'Seller'>(part.trim().toLowerCase());
    return parsed.ok ? parsed.value : null;
  });

/** What the caller may see beside the sellers' own rows; a failed probe counts as no. */
async function shownTo(deps: SellerSuperListDependencies, context: CallContext) {
  const held = await heldKeys(context, {
    [STATUS_KEY]: deps.statusProbe,
    [TAX_CHECK_KEY]: deps.taxCheckProbe,
  });
  return { showStatus: held.has(STATUS_KEY), showTaxChecks: held.has(TAX_CHECK_KEY) };
}

/** The filters of a file tab as the repository reads them. */
function pageQuery(
  openAreaCodes: readonly string[],
  selector: Selector,
  onlyIds: readonly Id<'Seller'>[] | null,
  order: SellerListOrder,
  offset: number,
  take: number,
): ListPageQuery {
  return {
    kind: selector.kind,
    outsideArea: selector.outsideArea,
    openAreaCodes,
    areaCode: selector.areaCode,
    activityId: selector.activityId,
    onlyIds,
    after: null,
    take,
    order,
    offset,
  };
}

function readTab(
  deps: SellerSuperListDependencies,
  context: CallContext,
  tab: FileTab,
  query: ListPageQuery,
): Promise<readonly ListedSeller[]> {
  const { list } = deps;
  if (tab === 'awaiting-review') return list.awaitingReview(context.market, query);
  if (tab === 'changes-needed') return list.changesNeeded(context.market, query);
  if (tab === 'incomplete') return list.incomplete(context.market, query);
  return list.all(context.market, query);
}

/** The ids a search names, or null without a search; `too-broad` past the cap (never a cut). */
async function candidatesOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  search: ListSearch | null,
): Promise<readonly Id<'Seller'>[] | null | 'too-broad'> {
  if (search === null) return null;
  const found = await deps.list.searchCandidates(context.market, search, SEARCH_CAP);
  return found.overflow ? 'too-broad' : found.ids;
}

/** The candidates within the limit: a search or named ids never reach a seller outside it. */
function withinLimit(
  named: readonly Id<'Seller'>[] | null,
  limit: Pick<SellerListLimit, 'sellerIds'> | null,
): readonly Id<'Seller'>[] | null {
  if (limit === null) return named;
  return named === null ? [...limit.sellerIds] : named.filter((id) => limit.sellerIds.has(id));
}

type FileTabRead = {
  /** The sellers the search, the limit and the tax-check filter leave; null when none of them asks. */
  readonly named: readonly Id<'Seller'>[] | null;
  /** The place of each open check in the order of work, for the sort `tax-due`. */
  readonly rank: ReadonlyMap<Id<'Seller'>, number>;
};

/** What a file tab may list, in the open unit. */
async function namedOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  selector: Selector,
  picked: readonly Id<'Seller'>[] | null,
  limit: SellerListLimit | null,
): Promise<Result<FileTabRead, SellerSuperListFailure>> {
  const found = picked ?? (await candidatesOf(deps, context, selector.search));
  if (found === 'too-broad') return err({ code: 'search.too-broad' });
  const named = withinLimit(found, limit);
  const { taxCheck } = selector;
  if (taxCheck === null) return ok({ named, rank: new Map() });
  const checks = (await deps.taxChecks.openChecks(context.market, deps.clock.now(), named))
    .filter((check) => matchesTaxCheckFilter(check, taxCheck))
    .sort(compareTaxChecks);
  // More ids than a file shows rows: the filters must be narrower, the list is never cut.
  if (checks.length > LIST_EXPORT_MAX_ROWS) return err({ code: 'search.too-broad' });
  return ok({
    named: checks.map((check) => check.sellerId),
    rank: new Map(checks.map((check, place) => [check.sellerId, place])),
  });
}

/** Every file `filter` names, by the order of work of their open checks. */
async function byTaxDue(
  deps: SellerSuperListDependencies,
  context: CallContext,
  tab: FileTab,
  filter: ListPageQuery,
  rank: FileTabRead['rank'],
  direction: SellerListOrder['direction'],
): Promise<readonly ListedSeller[]> {
  const files = await readTab(deps, context, tab, { ...filter, offset: 0, take: rank.size });
  const turn = direction === 'asc' ? 1 : -1;
  return [...files].sort((a, b) => turn * (rank.get(a.sellerId)! - rank.get(b.sellerId)!));
}

/** The order the seller files are read in: `tax-due` is not theirs, it is sorted afterwards. */
const fileOrderOf = ({ sort, direction }: ListQuery<SellerListSortKey>): SellerListOrder =>
  sort === 'tax-due' ? { key: 'queue', direction: 'desc' } : { key: sort, direction };

/**
 * Runs one unit on `sellers`' tables, read-only unless `writes` (the record of a read); a failure is
 * `sellers.unavailable`.
 */
async function inUnit<T>(
  deps: SellerSuperListDependencies,
  context: CallContext,
  work: () => Promise<Result<T, SellerSuperListFailure>>,
  writes = false,
): Promise<Result<T, SellerSuperListFailure>> {
  try {
    return await deps.unitOfWork.run<T, SellerSuperListFailure>(context.market, work, {
      readOnly: !writes,
    });
  } catch (error) {
    log.fail(context, 'read-failed', error);
    return err({ code: 'sellers.unavailable' });
  }
}

/** The files of `ids` in their order; a seller with no file in the Market is left out. */
async function filesOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  ids: readonly Id<'Seller'>[],
): Promise<readonly ListedSeller[]> {
  if (ids.length === 0) return [];
  const files = await deps.list.all(context.market, {
    kind: null,
    outsideArea: false,
    openAreaCodes: [],
    areaCode: null,
    onlyIds: ids,
    after: null,
    take: ids.length,
  });
  const byId = new Map(files.map((file) => [file.sellerId, file]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

const STATE_COUNT_OF: Readonly<Record<StateTab, keyof StateTabCounts>> = {
  'not-approved': 'notApproved',
  approved: 'approved',
  suspended: 'suspended',
};

type IdentityFailure =
  { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

/**
 * Walks `identity`'s pages of a state tab, newest first, until `want` ids are read or the tab
 * ends, in at most `maxCalls` calls of 100. `next` is where `identity` goes on (null at the end).
 */
async function walkState(
  directory: SellerAccountDirectory,
  context: CallContext,
  tab: StateTab,
  want: number,
  maxCalls: number,
): Promise<
  Result<
    {
      readonly ids: readonly Id<'Seller'>[];
      readonly next: Id<'Seller'> | null;
      readonly counts: StateTabCounts;
    },
    IdentityFailure
  >
> {
  const ids: Id<'Seller'>[] = [];
  let next: Id<'Seller'> | null = null;
  let counts: StateTabCounts | null = null;
  for (let calls = 0; calls < maxCalls; calls += 1) {
    let answer;
    try {
      answer = await directory.idsByState(context, {
        state: STATE_TABS[tab],
        before: next,
        limit: Math.max(1, Math.min(STATE_TAB_CALL_SIZE, want - ids.length)),
        reapplyLimitReached: null,
      });
    } catch (error) {
      return listIdentityFailed(log, context, error);
    }
    counts ??= stateTabCounts(answer);
    ids.push(...answer.sellerIds);
    next = answer.next;
    if (next === null || ids.length >= want) break;
  }
  return ok({ ids, next, counts: counts! });
}

/**
 * The limit a request reads under: the caller's own (`limit`), narrowed to the sellers with a commission
 * rate of their own when the filter asks for them. Asked before the unit. More sellers than a list or a
 * file shows rows is `search.too-broad`, never a cut.
 */
async function limitOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  selector: Selector,
  limit: SellerListLimit | null,
): Promise<Result<SellerListLimit | null, SellerSuperListFailure>> {
  if (!selector.ownRate) return ok(limit);
  const read = await deps.ownRates.of(context, null);
  if (!read.ok) {
    return err({ code: read.error === 'denied' ? 'access.denied' : 'sellers.unavailable' });
  }
  const own = [...read.value.keys()].filter((id) => limit === null || limit.sellerIds.has(id));
  if (own.length > LIST_EXPORT_MAX_ROWS) return err({ code: 'search.too-broad' });
  return ok({ sellerIds: new Set(own), recordRead: limit?.recordRead ?? null });
}

/** The own commission rates of a page; the list never fails for them. */
async function ownRatesOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  rows: readonly ListedSeller[],
): Promise<{
  readonly rates: ReadonlyMap<Id<'Seller'>, number>;
  readonly state: SellerSuperListPage['ownRates'];
}> {
  const read = await deps.ownRates.of(
    context,
    rows.map((row) => row.sellerId),
  );
  if (read.ok) return { rates: read.value, state: 'shown' };
  return { rates: new Map(), state: read.error === 'denied' ? 'hidden' : 'unavailable' };
}

/** The open checks of these sellers; empty for a caller who may not see them. */
async function taxChecksOf(
  deps: SellerSuperListDependencies,
  context: CallContext,
  ids: readonly Id<'Seller'>[],
  shown: boolean,
): Promise<Result<ReadonlyMap<string, SellerListTaxCheck>, SellerSuperListFailure>> {
  if (!shown || ids.length === 0) return ok(new Map());
  const now = deps.clock.now();
  const viewOf = (check: OpenTaxCheck): SellerListTaxCheck => ({
    problem: check.problem,
    registered: check.registered,
    registerSays: check.registerSays,
    since: check.since.toString(),
    settleBy: check.settleBy?.toString() ?? null,
    overdue: isTaxCheckOverdue(check, now),
  });
  return inUnit(deps, context, async () => {
    const checks = await deps.taxChecks.openChecks(context.market, now, ids);
    return ok(new Map(checks.map((check) => [check.sellerId as string, viewOf(check)])));
  });
}

function withActions(
  rows: readonly SellerListRow[],
  taxChecks: ReadonlyMap<string, SellerListTaxCheck>,
  rates: ReadonlyMap<Id<'Seller'>, number>,
): SellerSuperListRow[] {
  return rows.map((row) => ({
    ...row,
    taxCheck: taxChecks.get(row.sellerId) ?? null,
    ownRateBps: rates.get(row.sellerId as Id<'Seller'>) ?? null,
    actions: rowActions(row, ROW_RULES, new Set<string>()) as SellerListRowAction[],
  }));
}

/**
 * One page of the Sellers list: a tab, its filters and sort, page numbers with a total
 * (`paging=pages`) or Previous/Next without one, the tab counts and each row's actions.
 */
export async function listSellers(
  deps: SellerSuperListDependencies,
  context: CallContext,
  input: SellerSuperListInput,
  callerLimit: SellerListLimit | null = null,
): Promise<Result<SellerSuperListPage, SellerSuperListFailure>> {
  const record = recordOf(input, LIST_KEYS);
  if (!record.ok) return record;
  const selector = parseSelector(record.value);
  if (!selector.ok) return selector;
  const { tab } = selector.value;
  if (callerLimit !== null && tab !== 'all') return listQueryInvalid('view', 'tab');
  const namedIds = parseNamedIds(record.value, tab);
  if (!namedIds.ok) return namedIds;
  const query = parseQuery(record.value, selector.value);
  if (!query.ok) return query;
  const { page, pageSize, paging } = query.value;
  const { offset, limit: take } = pageWindow(query.value);
  // Page numbers stop at MAX_PAGED_ROWS (the extra row of Previous/Next only tells `hasNext`).
  if (offset + pageSize > MAX_PAGED_ROWS) return listQueryInvalid('page', 'range');

  const { showStatus, showTaxChecks } = await shownTo(deps, context);
  if (isStateTab(tab) && !showStatus) return err({ code: 'access.denied' });
  if (selector.value.taxCheck !== null && !showTaxChecks) return err({ code: 'access.denied' });
  const limited = await limitOf(deps, context, selector.value, callerLimit);
  if (!limited.ok) return limited;
  const limit = limited.value;
  const edited: EditedNamesByArea = await deps.areaNames.edited(context.market);
  const areas = await listAreasOf(deps, context, edited);

  let pageOf: ListPage<ListedSeller>;
  let counts: ListCounts;
  let stateCounts: StateTabCounts | null = null;
  if (isStateTab(tab)) {
    if (offset + pageSize > STATE_TAB_MAX_ROWS) return listQueryInvalid('page', 'range');
    const walked = await walkState(
      deps.directory,
      context,
      tab,
      Math.min(offset + take, STATE_TAB_MAX_ROWS),
      STATE_TAB_MAX_CALLS,
    );
    if (!walked.ok) return walked;
    stateCounts = walked.value.counts;
    const ids = walked.value.ids;
    // `identity` paged fewer ids than asked while more follow: the page is out of reach.
    const more = walked.value.next !== null;
    if (ids.length < offset + pageSize && more) {
      return listQueryInvalid('page', 'range');
    }
    const kept = ids.slice(offset, offset + pageSize);
    const hasNext =
      paging === 'pages'
        ? null
        : ids.length > offset + pageSize || (ids.length === offset + pageSize && more);
    const read = await inUnit(deps, context, async () =>
      ok({
        counts: await deps.list.counts(context.market),
        files: await filesOf(deps, context, kept),
      }),
    );
    if (!read.ok) return read;
    counts = read.value.counts;
    pageOf =
      hasNext === null
        ? listPage(read.value.files, query.value, stateCounts[STATE_COUNT_OF[tab]])
        : { items: read.value.files, page, pageSize, paging, total: null, hasNext };
  } else {
    const order = fileOrderOf(query.value);
    const fileTab = tab;
    const openAreaCodes = await deps.onboardingAreas.openCodes(context.market);
    const record = limit?.recordRead ?? null;
    const work = async () => {
      const tabCounts = await deps.list.counts(context.market);
      const asked = await namedOf(deps, context, selector.value, namedIds.value, limit);
      if (!asked.ok) return asked;
      const { named, rank } = asked.value;
      if (named !== null && named.length === 0) {
        await record?.(0);
        return ok({ counts: tabCounts, rows: [] as readonly ListedSeller[], total: 0 });
      }
      const filter = pageQuery(openAreaCodes, selector.value, named, order, offset, take);
      const total =
        paging === 'pages' ? await deps.list.countMatching(context.market, fileTab, filter) : null;
      const rows =
        query.value.sort === 'tax-due'
          ? (await byTaxDue(deps, context, fileTab, filter, rank, query.value.direction)).slice(
              offset,
              offset + take,
            )
          : await readTab(deps, context, fileTab, filter);
      // The extra row of Previous/Next only tells that more follow: it is not answered.
      await record?.(Math.min(rows.length, pageSize));
      return ok({ counts: tabCounts, rows, total });
    };
    const read = await inUnit(deps, context, work, record !== null);
    if (!read.ok) return read;
    counts = read.value.counts;
    pageOf = listPage(read.value.rows, query.value, read.value.total);
    if (showStatus) {
      try {
        const answer = await deps.directory.idsByState(context, {
          state: null,
          before: null,
          limit: 0,
          reapplyLimitReached: null,
        });
        stateCounts = stateTabCounts(answer);
      } catch (error) {
        return listIdentityFailed(log, context, error);
      }
    }
  }

  const decorated = await decorateListRows(deps, log, context, pageOf.items, showStatus, edited);
  if (!decorated.ok) return decorated;
  const own = await ownRatesOf(deps, context, pageOf.items);
  const taxChecks = await taxChecksOf(
    deps,
    context,
    pageOf.items.map((row) => row.sellerId),
    showTaxChecks,
  );
  if (!taxChecks.ok) return taxChecks;
  return ok({
    ...pageOf,
    items: withActions(decorated.value.rows, taxChecks.value, own.rates),
    tab,
    counts,
    stateCounts,
    areas,
    healthUnavailable: decorated.value.healthUnavailable,
    ownRates: own.state,
  });
}

// --- the export --------------------------------------------------------------------------------

const BASE_HEADERS = [
  'Store',
  'Slug',
  'Status',
  'Kind',
  'Submitted',
  'Answer due',
  'Service area',
  'Timezone',
  'Created',
  'Last changed',
  'Health band',
  'Health score',
] as const;
const HEADERS: Readonly<Record<SellerListExportColumn, string>> = {
  'commission-rate': 'Own commission rate (%)',
  'seller-id': 'Seller ID',
  'tax-check': 'Tax check',
  'tax-seller-answer': 'Tax registration, seller',
  'tax-register-answer': 'Tax registration, register',
  'tax-settle-by': 'Settle by',
};

const answerCell = (registered: boolean | null | undefined): string =>
  registered === true ? 'registered' : registered === false ? 'not-registered' : '';

function pickedCell(row: SellerSuperListRow, column: SellerListExportColumn): ExportCell {
  switch (column) {
    case 'commission-rate':
      return row.ownRateBps === null ? '' : row.ownRateBps / 100;
    case 'seller-id':
      return row.sellerId;
    case 'tax-check':
      return row.taxCheck?.problem ?? '';
    case 'tax-seller-answer':
      return answerCell(row.taxCheck?.registered);
    case 'tax-register-answer':
      return answerCell(row.taxCheck?.registerSays);
    case 'tax-settle-by':
      return row.taxCheck?.settleBy ?? '';
  }
}

function cellsOf(row: SellerSuperListRow, picked: readonly SellerListExportColumn[]): ExportCell[] {
  return [
    row.storeName ?? '',
    row.slug ?? '',
    row.status === null || row.status === 'hidden' ? '' : row.status,
    row.kind ?? '',
    row.submittedAt ?? '',
    row.reviewDueAt ?? '',
    row.serviceAreaName ?? row.serviceAreaCode ?? '',
    row.timezone ?? '',
    row.createdAt,
    row.lastChangedAt,
    row.health?.band ?? '',
    row.health?.score ?? '',
    ...picked.map((column) => pickedCell(row, column)),
  ];
}

/**
 * The sellers of the list as a CSV or XLSX file: the chosen `ids` (seller ids, at most 200; an id
 * with no file in the Market refuses the whole request as not found; no filter or sort beside them)
 * or what the selector keys match, in the list's sort, read in pages of 100. More than {@link
 * LIST_EXPORT_MAX_ROWS} is refused whole (`batch.too-large`). The status is blank unless the caller
 * holds `identity.seller-access.view`; a state tab needs it. The tax
 * columns are blank without `sellers.tax-registration.view`. The own commission rate (an optional
 * column) is blank for a seller on the general rate; a caller who may not see it is refused. The
 * owner's name and email are never exported (security review: personal data, no export permission or
 * audit). CSV cells that start with = + - @ get a leading quote (the shared builder).
 */
export async function exportSellers(
  deps: SellerSuperListDependencies,
  context: CallContext,
  input: SellerSuperListInput,
  callerLimit: SellerListLimit | null = null,
): Promise<Result<ExportFile, SellerSuperListFailure>> {
  const record = recordOf(input, EXPORT_KEYS);
  if (!record.ok) return record;
  const format = parseExportFormat(record.value['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(record.value['columns'], SELLER_LIST_EXPORT_COLUMNS);
  if (!columns.ok) return columns;

  const { showStatus, showTaxChecks } = await shownTo(deps, context);
  let chunks: () => AsyncGenerator<readonly ListedSeller[]>;
  if (columns.value.includes('commission-rate')) {
    const seen = await deps.ownRates.of(context, []);
    if (!seen.ok) {
      return err({ code: seen.error === 'denied' ? 'access.denied' : 'sellers.unavailable' });
    }
  }
  if (!absent(record.value['ids'])) {
    const raw = record.value['ids'];
    if (typeof raw !== 'string') return listQueryInvalid('ids', 'type');
    const clash = [...SELECTOR_KEYS, 'sort', 'direction'].find((key) => !absent(record.value[key]));
    if (clash !== undefined) return listQueryInvalid(clash, 'with-ids');
    const listed = parseSellerIds(raw, SELLER_EXPORT_MAX_IDS);
    if (!listed.ok) return listed;
    const wanted = listed.value;
    const recordRead = callerLimit?.recordRead ?? null;
    const work = async () => {
      const found = await filesOf(deps, context, withinLimit(wanted, callerLimit) ?? wanted);
      const all = found.length === wanted.length;
      // "Not among them" says something about the seller too: the refusal is recorded with 0 names,
      // so it leaves the unit as a value and the record is kept.
      await recordRead?.(all ? found.length : 0);
      return ok(all ? found : null);
    };
    const read = await inUnit(deps, context, work, recordRead !== null);
    if (!read.ok) return read;
    if (read.value === null) return err({ code: 'file.not-found' });
    const files = read.value;
    chunks = async function* () {
      for (let start = 0; start < files.length; start += EXPORT_CHUNK) {
        yield files.slice(start, start + EXPORT_CHUNK);
      }
      await Promise.resolve();
    };
  } else {
    const selector = parseSelector(record.value);
    if (!selector.ok) return selector;
    const { tab } = selector.value;
    if (callerLimit !== null && tab !== 'all') return listQueryInvalid('view', 'tab');
    const query = parseQuery(record.value, selector.value);
    if (!query.ok) return query;
    if (isStateTab(tab)) {
      if (!showStatus) return err({ code: 'access.denied' });
      const first = await walkStateForExport(deps, context, tab);
      if (!first.ok) return first;
      chunks = first.value;
    } else {
      if (selector.value.taxCheck !== null && !showTaxChecks) return err({ code: 'access.denied' });
      const limited = await limitOf(deps, context, selector.value, callerLimit);
      if (!limited.ok) return limited;
      const limit = limited.value;
      const recordRead = limit?.recordRead ?? null;
      const order = fileOrderOf(query.value);
      const openAreaCodes = await deps.onboardingAreas.openCodes(context.market);
      const size = async () => {
        const asked = await namedOf(deps, context, selector.value, null, limit);
        if (!asked.ok) return asked;
        const { named, rank } = asked.value;
        const filter = pageQuery(openAreaCodes, selector.value, named, order, 0, EXPORT_CHUNK);
        const total =
          named !== null && named.length === 0
            ? 0
            : await deps.list.countMatching(context.market, tab, filter);
        if (total > LIST_EXPORT_MAX_ROWS) {
          return err({ code: 'batch.too-large' as const, max: LIST_EXPORT_MAX_ROWS, total });
        }
        await recordRead?.(total);
        const ordered =
          query.value.sort === 'tax-due' && total > 0
            ? await byTaxDue(deps, context, tab, filter, rank, query.value.direction)
            : null;
        return ok({ filter, total, ordered });
      };
      const sized = await inUnit(deps, context, size, recordRead !== null);
      if (!sized.ok) return sized;
      const { filter, total, ordered } = sized.value;
      chunks = async function* () {
        if (ordered !== null) {
          for (let start = 0; start < ordered.length; start += EXPORT_CHUNK) {
            yield ordered.slice(start, start + EXPORT_CHUNK);
          }
          return;
        }
        for (let offset = 0; offset < total; offset += EXPORT_CHUNK) {
          const read = await inUnit(deps, context, async () =>
            ok(await readTab(deps, context, tab, { ...filter, offset })),
          );
          if (!read.ok) throw new Error('sellers.seller-list-export: the read failed');
          if (read.value.length === 0) return;
          yield read.value;
        }
      };
    }
  }

  const edited = await deps.areaNames.edited(context.market);
  const picked = columns.value;
  const showsTax = showTaxChecks && picked.some((column) => column.startsWith('tax-'));
  const source = chunks;
  async function* groups(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    yield [[...BASE_HEADERS, ...picked.map((column) => HEADERS[column])]];
    for await (const files of source()) {
      const decorated = await decorateListRows(deps, log, context, files, showStatus, edited);
      if (!decorated.ok) throw new Error(`sellers.seller-list-export: ${decorated.error.code}`);
      const taxChecks = await taxChecksOf(
        deps,
        context,
        files.map((file) => file.sellerId),
        showsTax,
      );
      if (!taxChecks.ok) throw new Error(`sellers.seller-list-export: ${taxChecks.error.code}`);
      let rates: ReadonlyMap<Id<'Seller'>, number> = new Map();
      if (picked.includes('commission-rate')) {
        const own = await ownRatesOf(deps, context, files);
        // A blank cell means "on the general rate": a failed read never writes one.
        if (own.state !== 'shown') throw new Error('sellers.seller-list-export: own rates');
        rates = own.rates;
      }
      yield withActions(decorated.value.rows, taxChecks.value, rates).map((row) =>
        cellsOf(row, picked),
      );
    }
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'sellers',
      sheetName: 'Sellers',
      day: deps.clock.now().toString().slice(0, 10),
      groups: groups(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

/**
 * A state tab's export: the first `identity` page is read now (its counts size the file, and a
 * refusal or an outage answers before the download starts); the rest are read as the file is
 * written, 100 ids and their files at a time.
 */
async function walkStateForExport(
  deps: SellerSuperListDependencies,
  context: CallContext,
  tab: StateTab,
): Promise<Result<() => AsyncGenerator<readonly ListedSeller[]>, SellerSuperListFailure>> {
  const first = await walkState(deps.directory, context, tab, STATE_TAB_CALL_SIZE, 1);
  if (!first.ok) return first;
  const total = first.value.counts[STATE_COUNT_OF[tab]];
  if (total > LIST_EXPORT_MAX_ROWS) {
    return err({ code: 'batch.too-large', max: LIST_EXPORT_MAX_ROWS, total });
  }
  const opening = first.value;
  return ok(async function* () {
    let ids = opening.ids;
    let next = opening.next;
    let read = 0;
    for (;;) {
      const page = ids;
      const files = await inUnit(deps, context, async () => ok(await filesOf(deps, context, page)));
      if (!files.ok) throw new Error('sellers.seller-list-export: the read failed');
      if (files.value.length > 0) yield files.value;
      read += ids.length;
      if (next === null || ids.length === 0 || read >= LIST_EXPORT_MAX_ROWS) return;
      const answer = await deps.directory.idsByState(context, {
        state: STATE_TABS[tab],
        before: next,
        limit: STATE_TAB_CALL_SIZE,
        reapplyLimitReached: null,
      });
      ids = answer.sellerIds;
      next = answer.next;
    }
  });
}
