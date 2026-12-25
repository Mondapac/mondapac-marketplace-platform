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
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import { displayStatusOf, type DisplayStatus } from '../domain/display-status';
import { CREATABLE_TYPES, type CreatableType, type FieldIssue } from '../domain/promotion';
import type { RejectionReason } from '../domain/review-rejection';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import {
  REVIEW_REASONS,
  type ReviewEntry,
  type ReviewReason,
  type ReviewSearch,
  type ReviewSort,
  type ReviewStatus,
} from './ports/review-queue.repository';
import {
  PROMOTION_EXPORT_MAX_IDS,
  PROMOTION_LIST_MAX_PAGE_SIZE,
  PROMOTION_LIST_PAGE_SIZE,
  STATUS_LABELS,
  TYPE_LABELS,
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
import type { PromotionListDependencies } from './promotions-dependencies';
import { promotionViewOf, type PromotionView } from './views';

// The admin review queue of seller promotions as a super list (marketing plan PR 0.5), and one
// entry of it with what an admin needs to decide. Every seller promotion enters the queue when it
// is created and each time the seller changes it, so it grows like the Promotions list does.
// Everything here only reads, and only for `promotions.promotion.manage`; the decision is
// `decideReview` in review-flow.ts.

export const REVIEW_LIST_VIEWS = ['open', 'approved', 'rejected', 'all'] as const;
export type ReviewListView = (typeof REVIEW_LIST_VIEWS)[number];

const STATUS: Readonly<Record<ReviewListView, ReviewStatus | null>> = {
  open: 'OPEN',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  all: null,
};

export const REVIEW_LIST_SORTS = ['opened', 'decided', 'starts'] as const;
export type ReviewListSort = (typeof REVIEW_LIST_SORTS)[number];

const SORT: Readonly<Record<ReviewListSort, ReviewSort>> = {
  opened: 'OPENED',
  decided: 'DECIDED',
  starts: 'STARTS',
};

/** Who waits longest comes first; the latest decision and the next start come first. */
const defaultDirection = (sort: ReviewListSort): SortDirection =>
  sort === 'decided' ? 'desc' : 'asc';

export const REVIEW_EXPORT_COLUMNS = [
  'seller',
  'type',
  'discount',
  'reason',
  'status',
  'starts',
  'opened',
  'decided',
] as const;
export type ReviewExportColumn = (typeof REVIEW_EXPORT_COLUMNS)[number];

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const REVIEW_FILTER_KEYS = ['reason', 'type', 'seller'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...REVIEW_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];
const EXPORT_BATCH = 500;
/** The most stores the seller filter offers. */
const SELLERS_MAX = 200;
/** The seller's latest entries shown beside the one under review. */
const HISTORY_MAX = 5;

export interface ReviewSelector {
  readonly view: ReviewListView;
  readonly q: string | null;
  readonly reasons: readonly ReviewReason[];
  readonly types: readonly CreatableType[];
  readonly sellerId: Id<'Seller'> | null;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readReviewSelector(query: Query, fields: FieldIssue[]): ReviewSelector {
  let sellerId: Id<'Seller'> | null = null;
  if (!absent(query['seller'])) {
    const parsed = parseId<'Seller'>(String(query['seller']));
    if (parsed.ok) sellerId = parsed.value;
    else fields.push({ path: 'seller', code: 'value' });
  }
  return {
    view: oneOf(query, 'view', REVIEW_LIST_VIEWS, fields) ?? 'open',
    q: readSearchText(query, fields),
    reasons: someOf(query, 'reason', REVIEW_REASONS, fields),
    types: someOf(query, 'type', CREATABLE_TYPES, fields),
    sellerId,
  };
}

export interface ReviewSeller {
  readonly id: Id<'Seller'>;
  /** Null when it cannot be read. */
  readonly storeName: string | null;
}

export interface ReviewListRow {
  readonly review: ReviewEntry;
  readonly promotion: PromotionView;
  /** What the state of the promotion reads as now. */
  readonly displayStatus: DisplayStatus;
  readonly seller: ReviewSeller;
}

export interface ReviewListPage extends ListPage<ReviewListRow> {
  readonly view: ReviewListView;
  /** The stores with an entry in the queue, whatever the filters: the seller filter's options. */
  readonly sellers: readonly ReviewSeller[];
}

type UnnamedRow = Omit<ReviewListRow, 'seller'>;
type Window = Pick<ReviewSearch, 'sort' | 'descending' | 'offset' | 'limit'>;

const searchOf = (selector: ReviewSelector, window: Window): ReviewSearch => ({
  text: selector.q,
  status: STATUS[selector.view],
  reasons: selector.reasons,
  types: selector.types,
  sellerId: selector.sellerId,
  onlyIds: null,
  ...window,
});

/** Only an admin, and only while promotions are on in the Market. */
async function opened(
  deps: PromotionListDependencies,
  context: CallContext,
): Promise<Result<null, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  return switched.ok ? ok(null) : switched;
}

/** The entries with their promotions as they are now. Inside the read unit. */
async function rowsOf(
  deps: PromotionListDependencies,
  context: CallContext,
  entries: readonly ReviewEntry[],
  now: Temporal.Instant,
): Promise<UnnamedRow[]> {
  const ids = [...new Set(entries.map((entry) => entry.promotionId))];
  if (ids.length === 0) return [];
  const records = await deps.promotions.findMany(context.market, ids);
  const usage = await deps.promotions.usageOf(context.market, ids);
  const byId = new Map(records.map((record) => [record.id, record]));
  return entries.flatMap((review) => {
    const record = byId.get(review.promotionId);
    if (record === undefined) return [];
    const promotion = promotionViewOf(record, usage.get(record.id));
    return [
      {
        review,
        promotion,
        displayStatus: displayStatusOf({ ...record, spentMinor: promotion.usage.spentMinor }, now),
      },
    ];
  });
}

/** The store names of sellers, read after the unit closes; one that cannot be read is null. */
async function sellersNamed(
  deps: PromotionListDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<(id: Id<'Seller'>) => ReviewSeller> {
  const ids = [...new Set(sellerIds)];
  const names = ids.length === 0 ? null : await deps.sellerNames.storeNames(context, ids);
  return (id) => ({
    id,
    storeName: names === null || names === 'unavailable' ? null : (names.get(id) ?? null),
  });
}

/** One tab and page of the queue, in the list query contract. */
export async function listReviewPage(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ReviewListPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readReviewSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    sorts: REVIEW_LIST_SORTS,
    defaultSort: 'opened',
    defaultDirection,
    defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
    maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / PROMOTION_LIST_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);

  const { sort, direction, page, pageSize, paging } = paged.value;
  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly UnnamedRow[];
      readonly total: number;
      readonly sellerIds: readonly Id<'Seller'>[];
    },
    PromotionsFailure
  >(
    context.market,
    async () => {
      const found = await deps.reviews.search(
        context.market,
        searchOf(selector, {
          sort: SORT[sort],
          descending: direction === 'desc',
          offset: (page - 1) * pageSize,
          // One more row than the page tells Previous and Next whether there is a next one.
          limit: paging === 'pages' ? pageSize : pageSize + 1,
        }),
      );
      return ok({
        rows: await rowsOf(deps, context, found.entries, deps.clock.now()),
        total: found.total,
        sellerIds: await deps.reviews.sellers(context.market, SELLERS_MAX),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { rows, total, sellerIds } = read.value;
  const named = await sellersNamed(deps, context, [
    ...sellerIds,
    ...rows.map((row) => row.review.sellerId),
  ]);
  return ok({
    ...listPage(
      rows.map((row) => ({ ...row, seller: named(row.review.sellerId) })),
      paged.value,
      paging === 'pages' ? total : null,
    ),
    view: selector.view,
    sellers: sellerIds.map(named),
  });
}

export interface ReviewListCounts {
  readonly counts: Readonly<Record<ReviewListView, number>>;
}

/** How many entries each tab holds under the same search and filters. */
export async function countReviewList(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ReviewListCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input?.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readReviewSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  return deps.unitOfWork.run<ReviewListCounts, PromotionsFailure>(
    context.market,
    async () => {
      const window: Window = { sort: 'OPENED', descending: false, offset: 0, limit: 1 };
      const found = await deps.reviews.countByStatus(context.market, searchOf(selector, window));
      const count = (status: ReviewStatus) => found.get(status) ?? 0;
      return ok({
        counts: {
          open: count('OPEN'),
          approved: count('APPROVED'),
          rejected: count('REJECTED'),
          all: count('OPEN') + count('APPROVED') + count('REJECTED'),
        },
      });
    },
    { readOnly: true },
  );
}

// --- one entry ----------------------------------------------------------------------------------

export interface ReviewProduct {
  readonly id: Id<'Product'>;
  /** The published name; null when the product has none now or it cannot be read. */
  readonly name: string | null;
}

export interface ReviewHistoryEntry {
  readonly promotionId: Id<'Promotion'>;
  readonly name: string;
  readonly status: ReviewStatus;
  readonly openedAt: Temporal.Instant;
  readonly rejectionReason: RejectionReason | null;
}

export interface ReviewDetailView extends ReviewListRow {
  /** What the promotion names: its products and the items of a bundle. Empty: all of the store. */
  readonly products: readonly ReviewProduct[];
  /** The seller's other entries: how they were decided, and the latest few. */
  readonly history: {
    readonly approved: number;
    readonly rejected: number;
    readonly latest: readonly ReviewHistoryEntry[];
  };
  /** Since when the seller sells here: the clock of "new seller". Null when it is not known. */
  readonly sellerActiveSince: Temporal.Instant | null;
}

/** One entry with what an admin needs to decide it: the terms, the products and the seller's past. */
export async function viewReview(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly reviewId?: unknown },
): Promise<Result<ReviewDetailView, PromotionsFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const id =
    typeof input?.reviewId === 'string' ? parseId<'PromotionReview'>(input.reviewId) : null;
  if (id === null || !id.ok) return invalid([{ path: 'reviewId', code: 'value' }]);
  const read = await deps.unitOfWork.run<
    UnnamedRow & Pick<ReviewDetailView, 'history'>,
    PromotionsFailure
  >(
    context.market,
    async () => {
      const now = deps.clock.now();
      const review = await deps.reviews.find(context.market, id.value);
      if (review === null) return err({ code: 'promotions.not-found' });
      const [row] = await rowsOf(deps, context, [review], now);
      if (row === undefined) return err({ code: 'promotions.not-found' });
      const ofSeller: ReviewSearch = {
        ...searchOf(readReviewSelector({ view: 'all' }, []), {
          sort: 'OPENED',
          descending: true,
          offset: 0,
          // The entry itself is among them and is left out.
          limit: HISTORY_MAX + 1,
        }),
        sellerId: review.sellerId,
      };
      const counted = await deps.reviews.countByStatus(context.market, ofSeller);
      const past = (await deps.reviews.search(context.market, ofSeller)).entries;
      const others = past.filter((entry) => entry.id !== review.id).slice(0, HISTORY_MAX);
      const itself = (status: ReviewStatus) => (review.status === status ? 1 : 0);
      return ok({
        ...row,
        history: {
          approved: (counted.get('APPROVED') ?? 0) - itself('APPROVED'),
          rejected: (counted.get('REJECTED') ?? 0) - itself('REJECTED'),
          latest: (await rowsOf(deps, context, others, now)).map((one) => ({
            promotionId: one.promotion.id,
            name: one.promotion.name,
            status: one.review.status,
            openedAt: one.review.openedAt,
            rejectionReason: one.review.rejection?.reason ?? null,
          })),
        },
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { review, promotion } = read.value;
  const productIds = [
    ...new Set([
      ...promotion.productIds,
      ...promotion.bundleItems.map((item) => item.productId),
      ...(promotion.giftProductId === null ? [] : [promotion.giftProductId]),
    ]),
  ];
  const named = await sellersNamed(deps, context, [review.sellerId]);
  const names =
    productIds.length === 0 ? null : await deps.productNames.productNames(context, productIds);
  return ok({
    ...read.value,
    seller: named(review.sellerId),
    products: productIds.map((productId) => ({
      id: productId,
      name: names === null || names === 'unavailable' ? null : (names.get(productId) ?? null),
    })),
    sellerActiveSince: await deps.sellerActivity.activeSince(context, review.sellerId),
  });
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<ReviewExportColumn, readonly string[]>> = {
  seller: ['Seller', 'Seller ID'],
  type: ['Type'],
  discount: ['Discount (%)', 'Discount amount', 'Currency'],
  reason: ['Why it is here'],
  status: ['Review', 'Promotion status', 'Rejection reason', 'Note to seller'],
  starts: ['Starts (UTC)'],
  opened: ['Waiting since (UTC)'],
  decided: ['Decided (UTC)'],
};
const REASON_LABELS: Readonly<Record<ReviewReason, string>> = {
  NEW_SELLER: 'New seller',
  HIGH_DISCOUNT: 'High discount',
  POST_REVIEW: 'After-the-fact check',
};
const REVIEW_LABELS: Readonly<Record<ReviewStatus, string>> = {
  OPEN: 'Open',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};
const REJECTION_LABELS: Readonly<Record<RejectionReason, string>> = {
  MISLEADING: 'Misleading discount or price',
  DISCOUNT_TOO_HIGH: 'Discount too high',
  WRONG_PRODUCTS: 'Wrong products',
  NAME_OR_TEXT: 'Name or text not allowed',
  OTHER: 'Other',
};

function discountCells(promotion: PromotionView): readonly ExportCell[] {
  const { currency } = promotion;
  // Of a tiered promotion the largest step, which is the last one.
  const reward = promotion.tiers.at(-1)?.reward ?? promotion.reward;
  return reward.kind === 'PERCENT'
    ? [reward.bps / 100, null, null]
    : [null, amountCell(reward.amount, currency), currency];
}

function cellsOf(column: ReviewExportColumn, row: ReviewListRow): readonly ExportCell[] {
  const { review, promotion, seller } = row;
  switch (column) {
    case 'seller':
      return [seller.storeName ?? 'Seller', seller.id];
    case 'type':
      return [TYPE_LABELS[promotion.type]];
    case 'discount':
      return discountCells(promotion);
    case 'reason':
      return [REASON_LABELS[review.reason]];
    case 'status':
      return [
        REVIEW_LABELS[review.status],
        STATUS_LABELS[row.displayStatus],
        review.rejection === null ? null : REJECTION_LABELS[review.rejection.reason],
        review.rejection?.note ?? null,
      ];
    case 'starts':
      return [promotion.startsAt.toString()];
    case 'opened':
      return [review.openedAt.toString()];
    case 'decided':
      return [review.decidedAt?.toString() ?? null];
  }
}

/**
 * The queue as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not an entry of
 * the Market refuses the whole file as not found) or what the tab, search and filters match, in
 * the list's sort. The ids, name and code are always there; `columns` adds the rest.
 */
export async function exportReviewList(
  deps: PromotionListDependencies,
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
  const columns = parseExportColumns(query['columns'], REVIEW_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readReviewSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    {
      sorts: REVIEW_LIST_SORTS,
      defaultSort: 'opened',
      defaultDirection,
      defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
      maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  let chosen: readonly Id<'PromotionReview'>[] | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), PROMOTION_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'PromotionReview'>(part.trim().toLowerCase());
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
      const search: ReviewSearch =
        chosen === null
          ? searchOf(selector, window)
          : { ...searchOf(readReviewSelector({ view: 'all' }, []), window), onlyIds: chosen };
      const rows: UnnamedRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const page = await deps.reviews.search(context.market, { ...search, offset });
        if (offset === 0) {
          const size = checkExportSize(page.total, page.total);
          if (!size.ok) return size;
          if (chosen !== null && page.total !== chosen.length) {
            return err({ code: 'promotions.not-found' });
          }
        }
        rows.push(...(await rowsOf(deps, context, page.entries, now)));
        if (page.entries.length < EXPORT_BATCH) return ok(rows);
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const named = await sellersNamed(
    deps,
    context,
    read.value.map((row) => row.review.sellerId),
  );
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'promotion-reviews',
      sheetName: 'Promotion reviews',
      day: now.toString().slice(0, 10),
      groups: inBatches(
        [
          'Review ID',
          'Promotion ID',
          'Name',
          'Code',
          ...columns.value.flatMap((column) => HEADERS[column]),
        ],
        read.value.map((row) => [
          row.review.id,
          row.promotion.id,
          row.promotion.name,
          row.promotion.code,
          ...columns.value.flatMap((column) =>
            cellsOf(column, { ...row, seller: named(row.review.sellerId) }),
          ),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
