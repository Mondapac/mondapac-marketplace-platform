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
import type { ApologyReason } from '../domain/apology';
import {
  COUPON_SOURCES,
  couponEndsAt,
  couponStateOf,
  type CouponRecord,
  type CouponReward,
  type CouponSource,
  type CouponState,
} from '../domain/coupon';
import { type FieldIssue, taxAllowsType } from '../domain/promotion';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import {
  COUPON_LIST_STATUSES,
  type CodePromotion,
  type CodePromotionStatus,
  type CouponGrantFilter,
  type CouponListStatus,
  type GeneratedCodes,
} from './ports/coupon-list.reader';
import {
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
import type { CouponListDependencies } from './promotions-dependencies';

// The admin Coupons list as a super list (marketing phase 1, PR 1.4). One row is one of the
// platform's codes: a public code, a set of generated codes, a code of a customer group, or one
// customer's personal coupon. The first three are promotions and there are few of them, so all of
// them are read and sorted here; personal coupons grow with the customers, so only the part of them
// that can be on the asked page is read (see `pageOf`).
//
// One route for the Viewer and the manager: without `promotions.promotion.manage` a row carries no
// cost; without `customers.customers.view` a personal coupon does not say whose it is, and the
// customer filter is refused. A seller's own codes are not here: they are in the Promotions list.
// Everything here only reads.

export const COUPON_LIST_VIEWS = ['all', 'active', 'used-up', 'expired'] as const;
export type CouponListView = (typeof COUPON_LIST_VIEWS)[number];
const VIEW_STATUS: Readonly<Record<CouponListView, CouponListStatus | null>> = {
  all: null,
  active: 'ACTIVE',
  'used-up': 'USED_UP',
  expired: 'EXPIRED',
};

export const COUPON_KINDS = ['CODE', 'CODES', 'GROUP', 'PERSONAL'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
export const COUPON_LIST_SORTS = ['created', 'uses'] as const;
export type CouponListSort = (typeof COUPON_LIST_SORTS)[number];
export const COUPON_MODES = ['test', 'real'] as const;

export const COUPON_EXPORT_COLUMNS = [
  'kind',
  'who',
  'status',
  'uses',
  'cost',
  'ends',
  'created',
] as const;
export type CouponExportColumn = (typeof COUPON_EXPORT_COLUMNS)[number];

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const COUPON_FILTER_KEYS = ['kind', 'source', 'status', 'mode', 'customer'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...COUPON_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];
const EXPORT_BATCH = 500;

export interface CouponSelector {
  readonly view: CouponListView;
  readonly q: string | null;
  readonly kinds: readonly CouponKind[];
  /** Why a personal coupon was given; with one only personal coupons are left. */
  readonly sources: readonly CouponSource[];
  readonly status: CouponListStatus | null;
  readonly mode: (typeof COUPON_MODES)[number] | null;
  readonly customerAccountId: Id<'Account'> | null;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readCouponSelector(query: Query, fields: FieldIssue[]): CouponSelector {
  let customerAccountId: Id<'Account'> | null = null;
  if (!absent(query['customer'])) {
    const parsed = parseId<'Account'>(String(query['customer']));
    if (parsed.ok) customerAccountId = parsed.value;
    else fields.push({ path: 'customer', code: 'value' });
  }
  return {
    view: oneOf(query, 'view', COUPON_LIST_VIEWS, fields) ?? 'all',
    q: readSearchText(query, fields),
    kinds: someOf(query, 'kind', COUPON_KINDS, fields),
    sources: someOf(query, 'source', COUPON_SOURCES, fields),
    status: oneOf(query, 'status', COUPON_LIST_STATUSES, fields),
    mode: oneOf(query, 'mode', COUPON_MODES, fields),
    customerAccountId,
  };
}

export interface CouponListRow {
  /** The promotion's id, or the coupon's of a personal one. */
  readonly id: string;
  readonly kind: CouponKind;
  readonly promotionId: Id<'Promotion'>;
  readonly name: string;
  /** The public code; null for generated codes and personal coupons, which nobody can read. */
  readonly code: string | null;
  readonly status: CouponListStatus;
  readonly testMode: boolean;
  readonly reward: CouponReward;
  readonly currency: string;
  readonly uses: number;
  /** Null: no limit. */
  readonly maxUses: number | null;
  /** `CODES` and a generated-code `GROUP`; null for the rest. */
  readonly codes: GeneratedCodes | null;
  /** The customer group the code is for. */
  readonly groupId: string | null;
  readonly personal: {
    /** Null for a caller who may not see customers. */
    readonly customerAccountId: Id<'Account'> | null;
    readonly source: CouponSource;
    readonly state: CouponState;
    readonly apologyReason: ApologyReason | null;
  } | null;
  readonly endsAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  /**
   * What the platform paid so far, for uses that hold; of generated codes the whole promotion's,
   * its personal coupons included. Null for a caller without `promotions.promotion.manage`.
   */
  readonly costMinor: bigint | null;
}

const NO_CODES: GeneratedCodes = {
  codes: 0,
  uses: 0,
  maxUses: 0,
  minUsesPerCode: 0,
  maxUsesPerCode: 0,
};

/** What a promotion with codes is now, whatever its codes. */
export function promotionStatusOf(
  { record, usage }: CodePromotion,
  now: Temporal.Instant,
): CodePromotionStatus {
  if (record.endsAt !== null && record.endsAt.epochMilliseconds <= now.epochMilliseconds) {
    return 'EXPIRED';
  }
  // The platform's own promotions are never waiting for approval or rejected.
  if (record.status !== 'ACTIVE') return 'PAUSED';
  if (
    (record.budgetMinor !== null && usage.spentMinor >= record.budgetMinor) ||
    (record.maxTotalUses !== null && usage.usesCount >= record.maxTotalUses)
  ) {
    return 'USED_UP';
  }
  return record.startsAt.epochMilliseconds > now.epochMilliseconds ? 'SCHEDULED' : 'ACTIVE';
}

/** A promotion's row: what is shown and what the filters and the sort read. */
interface PromotionRow {
  readonly source: CodePromotion;
  readonly kind: Exclude<CouponKind, 'PERSONAL'>;
  readonly status: CodePromotionStatus;
  readonly codes: GeneratedCodes | null;
  readonly uses: number;
}

function promotionRowOf(
  source: CodePromotion,
  status: CodePromotionStatus,
  generated: GeneratedCodes | undefined,
): PromotionRow {
  const isBatch = source.record.type === 'BATCH_CODE';
  const codes = isBatch ? (generated ?? NO_CODES) : null;
  const allUsed = codes !== null && codes.codes > 0 && codes.uses >= codes.maxUses;
  return {
    source,
    kind: source.record.segmentKind !== null ? 'GROUP' : isBatch ? 'CODES' : 'CODE',
    status: allUsed && (status === 'ACTIVE' || status === 'PAUSED') ? 'USED_UP' : status,
    codes,
    uses: codes === null ? source.usage.usesCount : codes.uses,
  };
}

interface Caller {
  readonly manager: boolean;
  readonly seesCustomers: boolean;
}

/** Everything the rows of one answer are made of, read once in the unit. */
interface Codes {
  readonly now: Temporal.Instant;
  readonly rows: readonly PromotionRow[];
  readonly byId: ReadonlyMap<Id<'Promotion'>, CodePromotion>;
  readonly statusOf: ReadonlyMap<Id<'Promotion'>, CodePromotionStatus>;
}

async function readCodes(deps: CouponListDependencies, context: CallContext): Promise<Codes> {
  const now = deps.clock.now();
  const promotions = await deps.couponList.codePromotions(context.market);
  const generated = await deps.couponList.generatedCodes(
    context.market,
    promotions
      .filter(({ record }) => record.type === 'BATCH_CODE' && record.systemPurpose == null)
      .map((one) => one.record.id),
  );
  const statusOf = new Map(promotions.map((one) => [one.record.id, promotionStatusOf(one, now)]));
  return {
    now,
    // One the platform keeps for itself has no codes: only its personal coupons are listed.
    rows: promotions.flatMap((one) =>
      one.record.systemPurpose == null
        ? [promotionRowOf(one, statusOf.get(one.record.id)!, generated.get(one.record.id))]
        : [],
    ),
    byId: new Map(promotions.map((one) => [one.record.id, one])),
    statusOf,
  };
}

const matchesText = ({ record }: CodePromotion, text: string | null): boolean =>
  text === null ||
  record.name.toLowerCase().includes(text.toLowerCase()) ||
  (record.code?.startsWith(text.toUpperCase()) ?? false);

/** What a selector asks of the two halves; null when it leaves none of a half. */
function searchOf(
  codes: Codes,
  selector: CouponSelector,
  ids: ReadonlySet<string> | null,
  status: CouponListStatus | null,
): {
  readonly promotions: readonly PromotionRow[];
  readonly grants: CouponGrantFilter | null;
} {
  const wanted = [status, selector.status].filter((one) => one !== null);
  const isKind = (kind: CouponKind) => selector.kinds.length === 0 || selector.kinds.includes(kind);
  const testMode = selector.mode === null ? null : selector.mode === 'test';
  const onlyPersonal = selector.sources.length > 0 || selector.customerAccountId !== null;
  const promotions = onlyPersonal
    ? []
    : codes.rows.filter(
        (row) =>
          isKind(row.kind) &&
          wanted.every((one) => one === row.status) &&
          (testMode === null || row.source.record.testMode === testMode) &&
          (ids === null || ids.has(row.source.record.id)) &&
          matchesText(row.source, selector.q),
      );
  // A tab and a status filter that differ leave nothing.
  const [first, second] = wanted;
  if (!isKind('PERSONAL') || (second !== undefined && first !== second)) {
    return { promotions, grants: null };
  }
  return {
    promotions,
    grants: {
      promotionIds:
        selector.q === null
          ? null
          : [...codes.byId.values()]
              .filter((one) => matchesText(one, selector.q))
              .map((one) => one.record.id),
      couponIds: ids === null ? null : ([...ids] as Id<'Coupon'>[]),
      customerAccountId: selector.customerAccountId,
      sources: selector.sources,
      testMode,
      status: first ?? null,
      promotionStatus: codes.statusOf,
    },
  };
}

interface Sorting {
  readonly sort: CouponListSort;
  readonly descending: boolean;
}

type Merged = { readonly id: string; readonly uses: number } & (
  | { readonly promotion: PromotionRow; readonly grant?: undefined }
  | { readonly grant: CouponRecord; readonly promotion?: undefined }
);

/** The order of both halves: ids are in time order, so they are "created" and break the ties. */
const compareBy =
  ({ sort, descending }: Sorting) =>
  (a: Merged, b: Merged): number => {
    const byId = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    const order = sort === 'uses' && a.uses !== b.uses ? a.uses - b.uses : byId;
    return descending ? -order : order;
  };

/**
 * The rows `offset` to `offset + limit` of both halves in one order. Of N promotions at most N can
 * stand before any personal coupon, so the coupons on the page are among those from `offset - N` to
 * `offset + limit` of their own order; the ones skipped before them are all before the page.
 */
async function pageOf(
  deps: CouponListDependencies,
  context: CallContext,
  search: ReturnType<typeof searchOf>,
  sorting: Sorting,
  window: { readonly offset: number; readonly limit: number },
  now: Temporal.Instant,
): Promise<readonly Merged[]> {
  const skipped = Math.max(0, window.offset - search.promotions.length);
  const grants =
    search.grants === null
      ? []
      : await deps.couponList.grants(
          context.market,
          search.grants,
          {
            sort: sorting.sort === 'uses' ? 'USES' : 'CREATED',
            descending: sorting.descending,
            offset: skipped,
            limit: window.offset + window.limit - skipped,
          },
          now,
        );
  const all: Merged[] = [
    ...search.promotions.map((promotion) => ({
      id: promotion.source.record.id,
      uses: promotion.uses,
      promotion,
    })),
    ...grants.map((grant) => ({ id: grant.id, uses: grant.uses, grant })),
  ];
  const start = search.grants === null ? window.offset : window.offset - skipped;
  return all.sort(compareBy(sorting)).slice(start, start + window.limit);
}

function statusOfCoupon(state: CouponState, promotion: CodePromotionStatus): CouponListStatus {
  switch (state) {
    case 'used':
    case 'held':
      return 'USED_UP';
    case 'cancelled':
      return 'CANCELLED';
    case 'ended':
      return 'EXPIRED';
    case 'ready':
      return promotion;
  }
}

/** The rows as the caller may see them. Inside the read unit. */
async function rowsOf(
  deps: CouponListDependencies,
  context: CallContext,
  codes: Codes,
  merged: readonly Merged[],
  caller: Caller,
): Promise<CouponListRow[]> {
  const grants = merged.flatMap((one) => (one.grant === undefined ? [] : [one.grant]));
  const cost = caller.manager
    ? await deps.couponList.costOf(
        context.market,
        grants.map((grant) => grant.codeHash),
      )
    : null;
  const apologies = await deps.apologies.ofCoupons(
    context.market,
    grants.filter((grant) => grant.source === 'APOLOGY').map((grant) => grant.id),
  );
  return merged.flatMap((one): CouponListRow[] => {
    if (one.promotion !== undefined) {
      const { source, kind, status, codes: generated, uses } = one.promotion;
      const { record, usage } = source;
      return [
        {
          id: record.id,
          kind,
          promotionId: record.id,
          name: record.name,
          code: record.code,
          status,
          testMode: record.testMode,
          reward: record.reward,
          currency: record.currency,
          uses,
          maxUses: generated === null ? record.maxTotalUses : generated.maxUses,
          codes: generated,
          groupId: record.segmentGroupId,
          personal: null,
          endsAt: record.endsAt,
          createdAt: record.createdAt,
          costMinor: caller.manager ? usage.platformShareMinor : null,
        },
      ];
    }
    const { grant } = one;
    const promotion = codes.byId.get(grant.promotionId);
    // Only the platform's own code promotions give coupons, so this never happens.
    if (promotion === undefined) return [];
    const { record } = promotion;
    const state = couponStateOf(grant, record, codes.now);
    return [
      {
        id: grant.id,
        kind: 'PERSONAL',
        promotionId: grant.promotionId,
        name: record.name,
        code: null,
        status: statusOfCoupon(state, codes.statusOf.get(record.id)!),
        testMode: grant.testMode,
        reward: grant.freeDelivery
          ? { kind: 'FREE_DELIVERY' }
          : grant.amountMinor === null
            ? record.reward
            : { kind: 'FIXED', amount: grant.amountMinor },
        currency: record.currency,
        uses: grant.uses,
        maxUses: grant.maxUses,
        codes: null,
        groupId: null,
        personal: {
          customerAccountId: caller.seesCustomers ? grant.customerAccountId : null,
          source: grant.source,
          state,
          apologyReason: apologies.get(grant.id)?.reason ?? null,
        },
        endsAt: couponEndsAt(grant, record),
        createdAt: grant.grantedAt,
        costMinor: cost === null ? null : (cost.get(grant.codeHash) ?? 0n),
      },
    ];
  });
}

/** Only an admin, and only while promotions are on; with what else the caller may see. */
async function opened(
  deps: CouponListDependencies,
  context: CallContext,
): Promise<Result<Caller & { readonly testModeOnly: boolean }, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await heldKeys(context, {
    manage: deps.manageProbe,
    customers: deps.customerDataProbe,
  });
  return ok({
    manager: held.has('manage'),
    seesCustomers: held.has('customers'),
    testModeOnly: !taxAllowsType(switched.value.rules, 'BATCH_CODE'),
  });
}

export interface CouponListPage extends ListPage<CouponListRow> {
  readonly view: CouponListView;
}

/** One tab and page of the platform's codes and coupons, in the list query contract. */
export async function listCouponPage(
  deps: CouponListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<CouponListPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readCouponSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    sorts: COUPON_LIST_SORTS,
    defaultSort: 'created',
    defaultDirection: () => 'desc',
    defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
    maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / PROMOTION_LIST_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  if (selector.customerAccountId !== null && !open.value.seesCustomers) {
    return err({ code: 'access.denied' });
  }
  const { sort, direction, page, pageSize, paging } = paged.value;
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly CouponListRow[]; readonly total: number | null },
    PromotionsFailure
  >(
    context.market,
    async () => {
      const codes = await readCodes(deps, context);
      const search = searchOf(codes, selector, null, VIEW_STATUS[selector.view]);
      const merged = await pageOf(
        deps,
        context,
        search,
        { sort, descending: direction === 'desc' },
        // One more row than the page tells Previous and Next whether there is a next one.
        { offset: (page - 1) * pageSize, limit: paging === 'pages' ? pageSize : pageSize + 1 },
        codes.now,
      );
      return ok({
        rows: await rowsOf(deps, context, codes, merged, open.value),
        total: paging === 'pages' ? await totalOf(deps, context, search, codes.now) : null,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok({ ...listPage(read.value.rows, paged.value, read.value.total), view: selector.view });
}

const totalOf = async (
  deps: CouponListDependencies,
  context: CallContext,
  search: ReturnType<typeof searchOf>,
  now: Temporal.Instant,
): Promise<number> =>
  search.promotions.length +
  (search.grants === null
    ? 0
    : await deps.couponList.countGrants(context.market, search.grants, now));

export interface CouponListCounts {
  readonly counts: Readonly<Record<CouponListView, number>>;
  /** The Market's tax ruling is open: every coupon of the platform is for test orders only. */
  readonly testModeOnly: boolean;
}

/** How many rows each tab holds under the same search and filters. */
export async function countCouponList(
  deps: CouponListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<CouponListCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readCouponSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  if (selector.customerAccountId !== null && !open.value.seesCustomers) {
    return err({ code: 'access.denied' });
  }
  return deps.unitOfWork.run<CouponListCounts, PromotionsFailure>(
    context.market,
    async () => {
      const codes = await readCodes(deps, context);
      const count = (view: CouponListView) =>
        totalOf(deps, context, searchOf(codes, selector, null, VIEW_STATUS[view]), codes.now);
      return ok({
        counts: {
          all: await count('all'),
          active: await count('active'),
          'used-up': await count('used-up'),
          expired: await count('expired'),
        },
        testModeOnly: open.value.testModeOnly,
      });
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<CouponExportColumn, readonly string[]>> = {
  kind: ['Kind', 'Number of codes'],
  who: ['Who', 'Customer ID', 'Customer group ID', 'Why given', 'Apology reason'],
  status: ['Status', 'Test orders only'],
  uses: ['Uses', 'Uses allowed'],
  cost: ['Cost so far', 'Currency'],
  ends: ['Ends (UTC)'],
  created: ['Created (UTC)'],
};
const KIND_LABELS: Readonly<Record<CouponKind, string>> = {
  CODE: 'Public code',
  CODES: 'Set of codes',
  GROUP: 'Group code',
  PERSONAL: 'Personal coupon',
};
const WHO_LABELS: Readonly<Record<CouponKind, string>> = {
  CODE: 'Everyone',
  CODES: 'Anyone with a code',
  GROUP: 'A customer group',
  PERSONAL: '1 customer',
};
const STATUS_LABELS: Readonly<Record<CouponListStatus, string>> = {
  ACTIVE: 'Active',
  SCHEDULED: 'Scheduled',
  PAUSED: 'Paused',
  USED_UP: 'Used up',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};
const SOURCE_LABELS: Readonly<Record<CouponSource, string>> = {
  GIFT: 'Gift',
  APOLOGY: 'Apology',
  PACK: 'Membership pack',
  POINTS: 'Points',
  INVITE: 'Invitation',
};
const REASON_LABELS: Readonly<Record<ApologyReason, string>> = {
  LATE_DELIVERY: 'Late delivery',
  MISSING_ITEM: 'Missing item',
  WRONG_ITEM: 'Wrong item',
  POOR_QUALITY: 'Poor quality',
  SERVICE_PROBLEM: 'Service problem',
  OTHER: 'Other',
};

function cellsOf(column: CouponExportColumn, row: CouponListRow): readonly ExportCell[] {
  switch (column) {
    case 'kind':
      return [KIND_LABELS[row.kind], row.codes?.codes ?? null];
    case 'who':
      return [
        WHO_LABELS[row.kind],
        row.personal?.customerAccountId ?? null,
        row.groupId,
        row.personal === null ? null : SOURCE_LABELS[row.personal.source],
        row.personal === null || row.personal.apologyReason === null
          ? null
          : REASON_LABELS[row.personal.apologyReason],
      ];
    case 'status':
      return [STATUS_LABELS[row.status], row.testMode ? 'Yes' : 'No'];
    case 'uses':
      return [row.uses, row.maxUses];
    case 'cost':
      return row.costMinor === null
        ? [null, null]
        : [amountCell(row.costMinor, row.currency), row.currency];
    case 'ends':
      return [row.endsAt?.toString() ?? null];
    case 'created':
      return [row.createdAt.toString()];
  }
}

/**
 * The coupons of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not a
 * row of this list refuses the whole file as not found) or what the tab, search and filters match,
 * in the list's sort. The ids, name and code are always there; `columns` adds the rest, and the cost
 * only for a manager.
 */
export async function exportCouponList(
  deps: CouponListDependencies,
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
  const columns = parseExportColumns(query['columns'], COUPON_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readCouponSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    {
      sorts: COUPON_LIST_SORTS,
      defaultSort: 'created',
      defaultDirection: () => 'desc',
      defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
      maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  if (
    (selector.customerAccountId !== null && !open.value.seesCustomers) ||
    (columns.value.includes('cost') && !open.value.manager)
  ) {
    return err({ code: 'access.denied' });
  }
  let chosen: ReadonlySet<string> | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), PROMOTION_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'Coupon'>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!listed.ok) return listed;
    chosen = new Set(listed.value);
  }
  const sorting = {
    sort: paged.value.sort,
    descending: paged.value.direction === 'desc',
  };
  const read = await deps.unitOfWork.run<
    { readonly rows: readonly CouponListRow[]; readonly now: Temporal.Instant },
    PromotionListFailure
  >(
    context.market,
    async () => {
      const codes = await readCodes(deps, context);
      const search =
        chosen === null
          ? searchOf(codes, selector, null, VIEW_STATUS[selector.view])
          : searchOf(codes, readCouponSelector({}, []), chosen, null);
      const total = await totalOf(deps, context, search, codes.now);
      const size = checkExportSize(total, total);
      if (!size.ok) return size;
      if (chosen !== null && total !== chosen.size) return err({ code: 'promotions.not-found' });
      const rows: CouponListRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const merged = await pageOf(
          deps,
          context,
          search,
          sorting,
          { offset, limit: EXPORT_BATCH },
          codes.now,
        );
        rows.push(...(await rowsOf(deps, context, codes, merged, open.value)));
        if (merged.length < EXPORT_BATCH) return ok({ rows, now: codes.now });
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'coupons',
      sheetName: 'Coupons',
      day: read.value.now.toString().slice(0, 10),
      groups: inBatches(
        ['ID', 'Promotion ID', 'Name', 'Code', ...columns.value.flatMap((one) => HEADERS[one])],
        read.value.rows.map((row) => [
          row.id,
          row.promotionId,
          row.name,
          row.code,
          ...columns.value.flatMap((column) => cellsOf(column, row)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
