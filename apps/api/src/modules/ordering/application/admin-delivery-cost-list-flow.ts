import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  COURIER_METHODS,
  COST_SORT_KEYS,
  DELIVERY_COST_SORT_KEYS,
  DELIVERY_COST_TABS,
  NO_DELIVERY_COST_COUNTS,
  deliveryCostStage,
  deliveryNet,
  tabTotal,
  type DeliveryCostCursor,
  type DeliveryCostExtra,
  type DeliveryCostFilter,
  type DeliveryCostPage,
  type DeliveryCostRecord,
  type DeliveryCostSort,
} from '../domain/admin-delivery-cost-list';
import { parseOrderReference, type ParsedOrderReference } from '../domain/order-reference';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { settled } from './order-labels';
import type { AdminDeliveryCostListReader } from './ports/admin-delivery-cost-list.reader';
import type { DeliveryCostAnswer, DeliveryCostReader } from './ports/delivery-cost.reader';
import type { OrderLabels } from './ports/order-labels';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_PAGED_ROWS,
  MAX_SEARCH_LENGTH,
  MIN_SEARCH_LENGTH,
  type ListScope,
  type ReadFailure,
} from './read-flow';

const logger = new Logger('AdminDeliveryCostList');

export interface AdminDeliveryCostListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly deliveryCosts: AdminDeliveryCostListReader;
  readonly labels: OrderLabels;
  readonly costReader: DeliveryCostReader;
}

/** The query of the admin Delivery costs list; every field is optional and checked here. */
export interface DeliveryCostListInput {
  /** The page from 1 (default 1); page x pageSize may not pass 1,000,000. */
  readonly page?: unknown;
  readonly pageSize?: unknown;
  /**
   * Previous/Next paging (List paging `prev-next`, and past row 1,000,000): `limit` rows from 1 to
   * 100, after `cursor` (the `nextCursor` of the page before). Newest payment first only; no
   * `page`, `pageSize`, `sort` or `direction` with it.
   */
  readonly cursor?: unknown;
  readonly limit?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  /** One of the tabs (all, cost-over-cap, in-progress, delivered, cancelled); default all. */
  readonly tab?: unknown;
  /** A seller order or order id, or an order reference (`MP-XXXX-XXXX`), exact. */
  readonly q?: unknown;
  /** Customer or store name, 2 to 80 characters (same rules as the Orders list). */
  readonly search?: unknown;
  readonly deliveryMethod?: unknown;
  readonly fleet?: unknown;
  readonly sellerId?: unknown;
  /** ISO instants: paid at or after `paidFrom`, before `paidTo`. */
  readonly paidFrom?: unknown;
  readonly paidTo?: unknown;
}

const FLEET = /^[a-z0-9_]{1,40}$/;

/** A cursor is `<paid-at ms>.<seller order id>`: opaque to callers, checked on the way in. */
export const encodeDeliveryCostCursor = (row: DeliveryCostCursor): string =>
  `${row.paidAt.epochMilliseconds}.${row.sellerOrderId}`;

function decodeCursor(value: unknown): DeliveryCostCursor | null {
  const match = typeof value === 'string' ? /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value) : null;
  const id = match === null ? null : parseId<'SellerOrder'>(match[2]!);
  if (match === null || id === null || !id.ok) return null;
  return {
    paidAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])),
    sellerOrderId: id.value,
  };
}

type Paging =
  | { readonly kind: 'pages'; readonly page: number; readonly pageSize: number }
  | {
      readonly kind: 'prev-next';
      readonly after: DeliveryCostCursor | null;
      readonly limit: number;
    };

interface Parsed {
  readonly filter: DeliveryCostFilter;
  readonly search: string | null;
  readonly sort: DeliveryCostSort;
  readonly paging: Paging;
}

function parse(input: DeliveryCostListInput): Result<Parsed, ReadFailure> {
  const fields: { path: string; code: string }[] = [];
  const whole = (value: unknown, min: number, max: number): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
      ? value
      : null;
  const oneOf = <T extends string>(path: string, value: unknown, list: readonly T[]): T | null => {
    if (value === undefined) return null;
    if (list.includes(value as T)) return value as T;
    fields.push({ path, code: 'value' });
    return null;
  };

  let page = 1;
  if (input.page !== undefined) {
    const given = whole(input.page, 1, MAX_PAGED_ROWS);
    if (given === null) fields.push({ path: 'page', code: 'range' });
    else page = given;
  }
  let pageSize = DEFAULT_PAGE_SIZE;
  if (input.pageSize !== undefined) {
    const given = whole(input.pageSize, 1, MAX_PAGE_SIZE);
    if (given === null) fields.push({ path: 'pageSize', code: 'range' });
    else pageSize = given;
  }
  const prevNext = input.cursor !== undefined || input.limit !== undefined;
  let after: DeliveryCostCursor | null = null;
  let limit = DEFAULT_PAGE_SIZE;
  if (prevNext) {
    for (const path of ['page', 'pageSize', 'sort', 'direction'] as const) {
      if (input[path] !== undefined) fields.push({ path, code: 'with-cursor' });
    }
    if (input.cursor !== undefined) {
      after = decodeCursor(input.cursor);
      if (after === null) fields.push({ path: 'cursor', code: 'format' });
    }
    if (input.limit !== undefined) {
      const given = whole(input.limit, 1, MAX_PAGE_SIZE);
      if (given === null) fields.push({ path: 'limit', code: 'range' });
      else limit = given;
    }
  }
  const key = oneOf('sort', input.sort, DELIVERY_COST_SORT_KEYS) ?? 'paid';
  const direction = oneOf('direction', input.direction, ['asc', 'desc'] as const) ?? 'desc';
  const tab = oneOf('tab', input.tab, DELIVERY_COST_TABS) ?? 'all';
  const deliveryMethod = oneOf('deliveryMethod', input.deliveryMethod, COURIER_METHODS);

  let reference: string | null = null;
  let orderReference: ParsedOrderReference | null = null;
  if (input.q !== undefined) {
    const text = typeof input.q === 'string' ? input.q.trim() : '';
    const id = parseId(text.toLowerCase());
    // Matched, never echoed or logged.
    const typed = parseOrderReference(text);
    if (id.ok) reference = id.value;
    else if (typed !== null) orderReference = typed;
    else fields.push({ path: 'q', code: 'format' });
  }
  let search: string | null = null;
  if (input.search !== undefined) {
    const text = typeof input.search === 'string' ? input.search.trim() : null;
    if (
      text !== null &&
      [...text].length >= MIN_SEARCH_LENGTH &&
      [...text].length <= MAX_SEARCH_LENGTH
    ) {
      search = text;
    } else fields.push({ path: 'search', code: 'length' });
  }
  let fleet: string | null = null;
  if (input.fleet !== undefined) {
    if (typeof input.fleet === 'string' && FLEET.test(input.fleet)) fleet = input.fleet;
    else fields.push({ path: 'fleet', code: 'format' });
  }
  let sellerId: Id<'Seller'> | null = null;
  if (input.sellerId !== undefined) {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed !== null && parsed.ok) sellerId = parsed.value;
    else fields.push({ path: 'sellerId', code: 'format' });
  }
  const instant = (path: string, value: unknown): Temporal.Instant | null => {
    if (value === undefined) return null;
    try {
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        return Temporal.Instant.from(value);
      }
    } catch {
      // falls through to the refusal below
    }
    fields.push({ path, code: 'format' });
    return null;
  };
  const paidFrom = instant('paidFrom', input.paidFrom);
  const paidTo = instant('paidTo', input.paidTo);
  if (paidFrom !== null && paidTo !== null && Temporal.Instant.compare(paidFrom, paidTo) >= 0) {
    fields.push({ path: 'paidTo', code: 'range' });
  }
  if (fields.length === 0 && !prevNext && page * pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    filter: {
      ids: null,
      tab,
      reference,
      orderReference,
      deliveryMethod,
      fleet,
      sellerId,
      paidFrom,
      paidTo,
      parties: null,
    },
    search,
    sort: prevNext ? { key: 'paid', direction: 'desc' } : { key, direction },
    paging: prevNext ? { kind: 'prev-next', after, limit } : { kind: 'pages', page, pageSize },
  });
}

/** A valid id no seller order has: it only asks shipping whether the caller holds its key. */
const PROBE_ID = '01900000-0000-7000-8000-000000000000' as Id<'SellerOrder'>;

/** Whether the caller may see delivery costs (shipping's key); any failure answers no. */
async function maySeeCosts(
  deps: AdminDeliveryCostListDependencies,
  context: CallContext,
): Promise<boolean> {
  try {
    return (await deps.costReader.costsOf(context, [PROBE_ID])).available;
  } catch {
    return false;
  }
}

/** True when the filter is only a tab: its total is then the tab's own count. */
function onlyTab(filter: DeliveryCostFilter): boolean {
  return (
    filter.ids === null &&
    filter.reference === null &&
    filter.orderReference === null &&
    filter.deliveryMethod === null &&
    filter.fleet === null &&
    filter.sellerId === null &&
    filter.paidFrom === null &&
    filter.paidTo === null &&
    filter.parties === null
  );
}

/**
 * The paid seller orders with a courier quote, for the admin Delivery costs list: one page with
 * its total and the per-tab counts, then the store and customer names and what the platform paid
 * fleets beyond the quote (advisory: one batched call each, in parallel, after the read unit has
 * closed; a refusal or a failure leaves its fields null and never fails the list). The search is
 * resolved by the owning modules before the read unit and fails closed, as on the Orders list.
 */
export async function listDeliveryCosts(
  deps: AdminDeliveryCostListDependencies,
  context: CallContext,
  input: DeliveryCostListInput,
  scope: ListScope = {},
): Promise<Result<DeliveryCostPage, ReadFailure>> {
  const parsed = parse(input ?? {});
  if (!parsed.ok) return parsed;
  const { paging } = parsed.value;
  let { sort } = parsed.value;
  // Sorting by the fleet price or the margin would rank rows by figures the caller may not see:
  // without shipping's key such a sort falls back to the default (newest payment first).
  if (COST_SORT_KEYS.includes(sort.key) && !(await maySeeCosts(deps, context))) {
    sort = { key: 'paid', direction: 'desc' };
  }
  // An export's selected rows narrow the list's own filter (an AND).
  let filter = { ...parsed.value.filter, ids: scope.ids ?? null };
  let searchCapped = false;
  let searchScope: DeliveryCostPage['searchScope'] = null;
  if (parsed.value.search !== null) {
    try {
      const [customers, stores] = await Promise.all([
        deps.labels.customerAccountsMatching(context, parsed.value.search),
        deps.labels.sellersMatching(context, parsed.value.search),
      ]);
      filter = {
        ...filter,
        parties: { accountIds: customers.accountIds, sellerIds: stores.sellerIds },
      };
      searchCapped = customers.capped || stores.capped;
      searchScope = customers.searched ? 'customers-and-stores' : 'stores';
    } catch {
      // Never log the text or the error (it may name the term).
      logger.warn({
        msg: 'ordering.admin-delivery-cost-search.lookup-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'ordering.search-unavailable' });
    }
  }
  const read = await deps.unitOfWork.run<
    {
      readonly records: readonly DeliveryCostRecord[];
      readonly total: number | null;
      readonly nextCursor: string | null;
      readonly counts: DeliveryCostPage['counts'];
    },
    ReadFailure
  >(
    context.market,
    async () => {
      const countsOf = () =>
        scope.skipCounts === true
          ? Promise.resolve(NO_DELIVERY_COST_COUNTS)
          : deps.deliveryCosts.countByTab(context.market);
      if (paging.kind === 'prev-next') {
        // One row more than asked tells whether a next page exists.
        const [rows, counts] = await Promise.all([
          deps.deliveryCosts.page(context.market, filter, sort, 0, paging.limit + 1, paging.after),
          countsOf(),
        ]);
        const records = rows.slice(0, paging.limit);
        const last = records[records.length - 1];
        const nextCursor =
          rows.length > paging.limit && last !== undefined
            ? encodeDeliveryCostCursor({ paidAt: last.paidAt, sellerOrderId: last.sellerOrderId })
            : null;
        return ok({ records, total: null, nextCursor, counts });
      }
      const { page, pageSize } = paging;
      const [records, counts] = await Promise.all([
        deps.deliveryCosts.page(context.market, filter, sort, (page - 1) * pageSize, pageSize),
        deps.deliveryCosts.countByTab(context.market),
      ]);
      // A tab with no other filter has its count already; only a narrower filter counts again.
      const total = onlyTab(filter)
        ? tabTotal(counts, filter.tab)
        : await deps.deliveryCosts.count(context.market, filter);
      return ok({ records, total, nextCursor: null, counts });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { records } = read.value;
  const [storeAnswer, customerAnswer, costAnswer] =
    records.length === 0
      ? [undefined, undefined, undefined]
      : await Promise.allSettled([
          deps.labels.storeNamesOf(context, [...new Set(records.map((r) => r.sellerId))]),
          deps.labels.customersOf(context, [...new Set(records.map((r) => r.accountId))]),
          deps.costReader.costsOf(context, [...new Set(records.map((r) => r.sellerOrderId))]),
        ]);
  const storeNames =
    storeAnswer === undefined ? undefined : settled(context, 'store-names', storeAnswer);
  const customers =
    customerAnswer === undefined ? undefined : settled(context, 'customers', customerAnswer);
  const costs: DeliveryCostAnswer | undefined =
    costAnswer === undefined
      ? { available: true, costs: new Map<Id<'SellerOrder'>, DeliveryCostExtra>() }
      : settled(context, 'delivery-costs', costAnswer);
  const available = costs?.available === true;
  // Only what was asked for: an id the answer adds is never shown. A delivery shipping knows
  // nothing about cost the platform nothing beyond the quote: the empty extra.
  const extraOf = (sellerOrderId: Id<'SellerOrder'>): DeliveryCostExtra | null =>
    available
      ? (costs.costs.get(sellerOrderId) ?? {
          fallbackFleet: null,
          bookedPrice: null,
          absorbed: null,
          capMinor: null,
          overCap: false,
          feesPaid: null,
          chargedPrice: null,
          chargedOther: null,
        })
      : null;
  return ok({
    rows: records.map(({ courierBooked, deliveryAttention, ...record }) => {
      const extra = extraOf(record.sellerOrderId);
      const net = deliveryNet({ ...record, courierBooked, deliveryAttention }, extra);
      return {
        ...record,
        // The cost figures follow shipping's key: without it, "not available", never a number.
        fleetPrice: available ? record.fleetPrice : null,
        margin: available ? record.margin : null,
        stage: deliveryCostStage(record),
        extra,
        net: net?.amount ?? null,
        netStatus: net?.status ?? null,
        storeName: storeNames?.get(record.sellerId) ?? null,
        customer: customers?.get(record.accountId) ?? null,
        actions: ['view-order'] as const,
      };
    }),
    counts: read.value.counts,
    total: read.value.total,
    page: paging.kind === 'pages' ? paging.page : null,
    pageSize: paging.kind === 'pages' ? paging.pageSize : paging.limit,
    nextCursor: read.value.nextCursor,
    searchCapped,
    searchScope,
    costsAvailable: available,
  });
}
