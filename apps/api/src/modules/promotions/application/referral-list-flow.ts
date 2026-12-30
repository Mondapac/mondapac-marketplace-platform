import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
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
  MAX_PAGED_ROWS,
  heldKeys,
  listPage,
  parseListQuery,
  type ListPage,
} from '../../../platform/list-query';
import {
  REFERRAL_HOLD_REASONS,
  REFERRAL_REJECT_REASONS,
  type ReferralFinding,
  type ReferralHoldReason,
  type ReferralRecord,
  type ReferralRejectReason,
  type ReferralReopening,
  type ReferralStatus,
} from '../domain/credit';
import type { FieldIssue } from '../domain/promotion';
import type { ReferralTermsRecord } from '../domain/referral-terms';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { ReferralListFilter } from './ports/referral-list.reader';
import {
  EXPORT_BATCH,
  PROMOTION_EXPORT_MAX_IDS,
  PROMOTION_LIST_MAX_PAGE_SIZE,
  PROMOTION_LIST_PAGE_SIZE,
  absent,
  amountCell,
  closedQuery,
  inBatches,
  invalid,
  numbered,
  oneOf,
  readSearchText,
  someOf,
  type PromotionListFailure,
  type Query,
} from './promotion-list-flow';
import type { ReferralListDependencies } from './promotions-dependencies';

// The admin list of buyer referrals as a super list (marketing plan PR 3.3); its "Needs review" tab
// is where held ones are decided. Who the two people are is shown only with
// `customers.customers.view`, and nobody can look for a person without it. Everything here only reads.

export const REFERRAL_LIST_VIEWS = [
  'all',
  'waiting',
  'return-period',
  'review',
  'rewarded',
  'refused',
  'expired',
] as const;
export type ReferralListView = (typeof REFERRAL_LIST_VIEWS)[number];
const VIEW_STATUS: Readonly<Record<ReferralListView, ReferralStatus | null>> = {
  all: null,
  waiting: 'PENDING',
  'return-period': 'WAITING',
  review: 'HELD',
  rewarded: 'QUALIFIED',
  refused: 'REJECTED',
  expired: 'EXPIRED',
};
export const REFERRAL_LIST_SORTS = ['created', 'held'] as const;
export const REFERRAL_EXPORT_COLUMNS = [
  'people',
  'status',
  'reasons',
  'order',
  'cost',
  'joined',
  'decided',
] as const;
export type ReferralExportColumn = (typeof REFERRAL_EXPORT_COLUMNS)[number];

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const REFERRAL_FILTER_KEYS = ['reason', 'refusal', 'customer'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...REFERRAL_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

export interface ReferralSelector {
  readonly view: ReferralListView;
  /** The id of a referral, an order or (for who may see customers) a customer. */
  readonly q: string | null;
  readonly reasons: readonly ReferralHoldReason[];
  readonly refusals: readonly ReferralRejectReason[];
  readonly customerAccountId: Id<'Account'> | null;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readReferralSelector(query: Query, fields: FieldIssue[]): ReferralSelector {
  let customerAccountId: Id<'Account'> | null = null;
  if (!absent(query['customer'])) {
    const parsed = parseId<'Account'>(String(query['customer']));
    if (parsed.ok) customerAccountId = parsed.value;
    else fields.push({ path: 'customer', code: 'value' });
  }
  return {
    view: oneOf(query, 'view', REFERRAL_LIST_VIEWS, fields) ?? 'all',
    q: readSearchText(query, fields),
    reasons: someOf(query, 'reason', REFERRAL_HOLD_REASONS, fields),
    refusals: someOf(query, 'refusal', REFERRAL_REJECT_REASONS, fields),
    customerAccountId,
  };
}

export interface ReferralListRow {
  readonly id: Id<'Referral'>;
  /** What it is now: EXPIRED once its time ran out, whether or not its row says so yet. */
  readonly status: ReferralStatus;
  readonly joinedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  /** Null for a caller who may not see customers. */
  readonly people: {
    readonly referrerAccountId: Id<'Account'>;
    readonly refereeAccountId: Id<'Account'>;
  } | null;
  readonly orderId: Id<'Order'> | null;
  readonly heldAt: Temporal.Instant | null;
  /** When the return period of the order of a WAITING one ends, or it is looked at again. */
  readonly dueAt: Temporal.Instant | null;
  readonly holdReasons: readonly ReferralHoldReason[];
  /** An admin asked for its release and the worker has not answered yet. */
  readonly releaseRequestedAt: Temporal.Instant | null;
  readonly lastCheck: {
    readonly at: Temporal.Instant;
    readonly findings: readonly ReferralFinding[];
  } | null;
  readonly rejectReason: ReferralRejectReason | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decidedByPerson: boolean;
  /** An admin opened it again after it was refused; by whom is in the activity log. */
  readonly reopened: Pick<ReferralReopening, 'at' | 'from' | 'reason' | 'ticketRef'> | null;
  readonly costMinor: bigint | null;
  /** The published terms it was made under; null for one older than the versions. */
  readonly terms: ReferralTermsRecord | null;
}

/** Only an admin, and only while promotions are on; with whether the caller may see customers. */
async function opened(
  deps: ReferralListDependencies,
  context: CallContext,
): Promise<
  Result<{ readonly seesCustomers: boolean; readonly currency: string }, PromotionsFailure>
> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await heldKeys(context, { customers: deps.customerDataProbe });
  return ok({ seesCustomers: held.has('customers'), currency: switched.value.currency });
}

/** What the reader looks for; null when nothing can match (a search text that is no id). */
function filterOf(
  selector: ReferralSelector,
  view: ReferralListView,
  seesCustomers: boolean,
): ReferralListFilter | null {
  let search: ReferralListFilter['search'] = null;
  if (selector.q !== null) {
    const id = parseId(selector.q.toLowerCase());
    if (!id.ok) return null;
    search = { id: id.value, accounts: seesCustomers };
  }
  return {
    status: VIEW_STATUS[view],
    search,
    ids: null,
    holdReasons: selector.reasons,
    rejectReasons: selector.refusals,
    customerAccountId: selector.customerAccountId,
  };
}

async function rowsOf(
  deps: ReferralListDependencies,
  context: CallContext,
  records: readonly ReferralRecord[],
  seesCustomers: boolean,
  now: Temporal.Instant,
): Promise<ReferralListRow[]> {
  const termsIds = new Set(records.flatMap((one) => (one.termsId === null ? [] : [one.termsId])));
  const terms = new Map(
    (await deps.referralTerms.findMany(context.market, [...termsIds])).map((one) => [one.id, one]),
  );
  return records.map((one) => ({
    id: one.id,
    status:
      one.status === 'PENDING' && one.expiresAt.epochMilliseconds <= now.epochMilliseconds
        ? 'EXPIRED'
        : one.status,
    joinedAt: one.createdAt,
    expiresAt: one.expiresAt,
    people: seesCustomers
      ? { referrerAccountId: one.referrerAccountId, refereeAccountId: one.refereeAccountId }
      : null,
    orderId: one.qualifyingOrderId,
    heldAt: one.heldAt,
    dueAt: one.dueAt,
    holdReasons: one.holdReasons ?? [],
    releaseRequestedAt: one.releaseRequest?.at ?? null,
    lastCheck: one.lastCheck,
    rejectReason: one.rejectReason,
    decidedAt: one.decidedAt,
    decidedByPerson: one.decidedBy !== null,
    reopened: one.reopened,
    costMinor: one.costMinor,
    terms: one.termsId === null ? null : (terms.get(one.termsId) ?? null),
  }));
}

export interface ReferralListPage extends ListPage<ReferralListRow> {
  readonly view: ReferralListView;
  readonly currency: string;
}

/** One tab and page of the referrals, in the list query contract. */
export async function listReferralPage(
  deps: ReferralListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ReferralListPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { seesCustomers, currency } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readReferralSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    sorts: REFERRAL_LIST_SORTS,
    defaultSort: 'created',
    defaultDirection: () => 'desc',
    defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
    maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / PROMOTION_LIST_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  if (selector.customerAccountId !== null && !seesCustomers) return err({ code: 'access.denied' });
  const { sort, direction, page, pageSize, paging } = paged.value;
  const filter = filterOf(selector, selector.view, seesCustomers);
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly ReferralListRow[]; readonly total: number | null },
    PromotionsFailure
  >(
    market,
    async () => {
      if (filter === null) return ok({ rows: [], total: paging === 'pages' ? 0 : null });
      const records = await deps.referralList.list(
        market,
        filter,
        {
          sort: sort === 'held' ? 'HELD' : 'CREATED',
          descending: direction === 'desc',
          offset: (page - 1) * pageSize,
          // One more row than the page tells Previous and Next whether there is a next one.
          limit: paging === 'pages' ? pageSize : pageSize + 1,
        },
        now,
      );
      return ok({
        rows: await rowsOf(deps, context, records, seesCustomers, now),
        total: paging === 'pages' ? await deps.referralList.count(market, filter, now) : null,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok({
    ...listPage(read.value.rows, paged.value, read.value.total),
    view: selector.view,
    currency,
  });
}

export type ReferralListCounts = Readonly<Record<ReferralListView, number>>;

/** How many rows each tab holds under the same search and filters. */
export async function countReferralList(
  deps: ReferralListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ReferralListCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { seesCustomers } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readReferralSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  if (selector.customerAccountId !== null && !seesCustomers) return err({ code: 'access.denied' });
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReferralListCounts, PromotionsFailure>(
    context.market,
    async () => {
      const counts: Record<ReferralListView, number> = {
        all: 0,
        waiting: 0,
        'return-period': 0,
        review: 0,
        rewarded: 0,
        refused: 0,
        expired: 0,
      };
      for (const view of REFERRAL_LIST_VIEWS) {
        const filter = filterOf(selector, view, seesCustomers);
        if (filter !== null) {
          counts[view] = await deps.referralList.count(context.market, filter, now);
        }
      }
      return ok(counts);
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<ReferralExportColumn, readonly string[]>> = {
  people: ['Referrer ID', 'Friend ID'],
  status: ['Status'],
  reasons: ['Why held', 'Last check (UTC)', 'Last check found', 'Why refused'],
  order: ['Order ID'],
  cost: ['Cost at most', 'Currency', 'Reward version'],
  joined: ['Joined (UTC)', 'Order needed by (UTC)'],
  decided: ['Held (UTC)', 'Decided (UTC)', 'Decided by'],
};
const STATUS_LABELS: Readonly<Record<ReferralStatus, string>> = {
  PENDING: 'Waiting for first order',
  WAITING: 'Return period',
  HELD: 'Needs review',
  QUALIFIED: 'Rewarded',
  REJECTED: 'Refused',
  EXPIRED: 'Expired',
};
const REASON_LABELS: Readonly<Record<ReferralFinding | ReferralRejectReason, string>> = {
  SAME_ADDRESS: 'Same delivery address',
  SAME_PHONE: 'Same phone number',
  ADDRESS_UNKNOWN: 'Addresses could not be compared',
  PHONE_UNKNOWN: 'Phone numbers could not be compared',
  CARD_UNKNOWN: 'Cards could not be compared',
  BUDGET_USED: 'Monthly budget used',
  REWARD_UNAVAILABLE: 'Reward cannot be given',
  FRIENDS_SAME_ADDRESS: 'Same address as another friend',
  FRIENDS_SAME_PHONE: 'Same phone number as another friend',
  FRIENDS_SAME_CARD: 'Same card as another friend',
  FRIENDS_NOT_COMPARED: 'Not compared with every friend',
  REOPENED: 'Opened again after a refusal',
  SAME_CARD: 'Same card',
  OTHER_SOURCE: 'Someone else brought the buyer',
  ORDER_RETURNED: 'Order returned',
  ORDER_ON_HOLD: 'Order payout on hold',
  ORDER_DISPUTED: 'Order disputed',
  CAP_REACHED: 'Referrer has the most rewards',
  NOT_PAYABLE: 'Rewards cannot be paid now',
  SAME_HOUSEHOLD: 'Same household',
  SAME_PAYMENT: 'Same payment card',
  NOT_GENUINE: 'Not a genuine friend',
  BUDGET_EXHAUSTED: 'Budget used',
};
const labels = (reasons: readonly (ReferralFinding | ReferralRejectReason)[]): string | null =>
  reasons.length === 0 ? null : reasons.map((one) => REASON_LABELS[one]).join('; ');

function cellsOf(
  column: ReferralExportColumn,
  row: ReferralListRow,
  currency: string,
): readonly ExportCell[] {
  const at = (instant: Temporal.Instant | null) => instant?.toString() ?? null;
  switch (column) {
    case 'people':
      return [row.people?.referrerAccountId ?? null, row.people?.refereeAccountId ?? null];
    case 'status':
      return [STATUS_LABELS[row.status]];
    case 'reasons':
      return [
        labels(row.holdReasons),
        at(row.lastCheck?.at ?? null),
        labels(row.lastCheck?.findings ?? []),
        row.rejectReason === null ? null : REASON_LABELS[row.rejectReason],
      ];
    case 'order':
      return [row.orderId];
    case 'cost':
      return [
        row.costMinor === null ? null : amountCell(row.costMinor, currency),
        row.costMinor === null ? null : currency,
        row.terms?.version ?? null,
      ];
    case 'joined':
      return [at(row.joinedAt), at(row.expiresAt)];
    case 'decided':
      return [
        at(row.heldAt),
        at(row.decidedAt),
        row.decidedAt === null ? null : row.decidedByPerson ? 'Admin' : 'System',
      ];
  }
}

/**
 * The referrals of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is no
 * referral refuses the whole file as not found) or what the tab, search and filters match, in the
 * list's sort. The id is always there; `columns` adds the rest, and `people` only for a caller who
 * may see customers.
 */
export async function exportReferralList(
  deps: ReferralListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { seesCustomers, currency } = open.value;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, EXPORT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], REFERRAL_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readReferralSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    {
      sorts: REFERRAL_LIST_SORTS,
      defaultSort: 'created',
      defaultDirection: () => 'desc',
      defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
      maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  const asksForPeople = selector.customerAccountId !== null || columns.value.includes('people');
  if (asksForPeople && !seesCustomers) return err({ code: 'access.denied' });
  let filter = filterOf(selector, selector.view, seesCustomers);
  let chosen: number | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), PROMOTION_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'Referral'>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!listed.ok) return listed;
    const ids = [...new Set(listed.value)];
    chosen = ids.length;
    filter = { ...filterOf(readReferralSelector({}, []), 'all', seesCustomers)!, ids };
  }
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly ReferralListRow[], PromotionListFailure>(
    market,
    async () => {
      if (filter === null) return ok([]);
      const total = await deps.referralList.count(market, filter, now);
      const size = checkExportSize(total, total);
      if (!size.ok) return size;
      if (chosen !== null && total !== chosen) return err({ code: 'promotions.not-found' });
      const rows: ReferralListRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const records = await deps.referralList.list(
          market,
          filter,
          {
            sort: paged.value.sort === 'held' ? 'HELD' : 'CREATED',
            descending: paged.value.direction === 'desc',
            offset,
            limit: EXPORT_BATCH,
          },
          now,
        );
        rows.push(...(await rowsOf(deps, context, records, seesCustomers, now)));
        if (records.length < EXPORT_BATCH) return ok(rows);
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'referrals',
      sheetName: 'Referrals',
      day: now.toString().slice(0, 10),
      groups: inBatches(
        ['ID', ...columns.value.flatMap((one) => HEADERS[one])],
        read.value.map((row) => [
          row.id,
          ...columns.value.flatMap((column) => cellsOf(column, row, currency)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
