import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  allShipments,
  COURIER_TABS,
  PICKUP_TABS,
  NO_SHIPMENT_COUNTS,
  type ShipmentCursor,
  SHIPMENT_SORT_KEYS,
  SHIPMENT_STAGES,
  shipmentRowActions,
  shipmentStage,
  type ShipmentListFilter,
  type ShipmentListPage,
  type ShipmentCarrierProgress,
  type ShipmentListRecord,
  type ShipmentSort,
} from '../domain/admin-shipment-list';
import { collectDeadlineOf } from '../domain/acceptance';
import { DELIVERY_METHODS, type DeliveryAttention } from '../domain/delivery-method';
import { CANCEL_KINDS, TRACKING } from '../domain/order';
import { parseOrderReference, type ParsedOrderReference } from '../domain/order-reference';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { settled } from './order-labels';
import type { AdminShipmentListReader } from './ports/admin-shipment-list.reader';
import type { OrderFilter } from './ports/order.repository';
import type { CarrierProgressAnswer, CarrierProgressReader } from './ports/carrier-progress.reader';
import type { OrderLabels } from './ports/order-labels';
import type { OrderingPolicy } from './ports/ordering-policy';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_PAGED_ROWS,
  MAX_SEARCH_LENGTH,
  MIN_SEARCH_LENGTH,
  type ListScope,
  type ReadFailure,
} from './read-flow';

const logger = new Logger('AdminShipmentList');

export interface AdminShipmentListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly shipments: AdminShipmentListReader;
  readonly labels: OrderLabels;
  readonly carrierProgress: CarrierProgressReader;
  /** Refunds on, and the ready grace of the acceptance settings: when a waiting pickup cancels. */
  readonly policy: Pick<OrderingPolicy, 'refundsEnabled' | 'acceptanceRules'>;
}

/** The query of the admin Shipments list; every field is optional and checked here. */
export interface ShipmentListInput {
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
  readonly stage?: unknown;
  /** A seller order or order id, or a tracking reference, exact. */
  readonly q?: unknown;
  /** Customer or store name, 2 to 80 characters (same rules as the Orders list). */
  readonly search?: unknown;
  readonly deliveryMethod?: unknown;
  readonly attention?: unknown;
  /** `true`: only open seller orders flagged Cost over cap. */
  readonly costOverCap?: unknown;
  /** A courier tab (waiting, problems, booked, on-the-way, delivered, all): courier parts only. */
  readonly courier?: unknown;
  /** A pickup tab (waiting, collected, uncollected, all): pickup parts only. */
  readonly pickup?: unknown;
  /** Who cancelled it: one of the cancel kinds (admin, seller-rejected, customer, ...). */
  readonly cancelKind?: unknown;
  readonly fleet?: unknown;
  readonly sellerId?: unknown;
  /** ISO instants: paid, and shipped, at or after `...From`, before `...To`. */
  readonly paidFrom?: unknown;
  readonly paidTo?: unknown;
  readonly shippedFrom?: unknown;
  readonly shippedTo?: unknown;
  /**
   * Not an HTTP key: the parts export of the Orders list passes that list's own checked filter, and
   * only the seller orders of the orders it keeps are listed (and counted, with no tab shortcut).
   */
  readonly orderFilter?: OrderFilter | null;
}

const ATTENTION: readonly (DeliveryAttention | 'any')[] = [
  'any',
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
];
const FLEET = /^[a-z0-9_]{1,40}$/;

/** A cursor is `<paid-at ms>.<seller order id>`: opaque to callers, checked on the way in. */
export const encodeShipmentCursor = (row: ShipmentCursor): string =>
  `${row.paidAt.epochMilliseconds}.${row.sellerOrderId}`;

function decodeCursor(value: unknown): ShipmentCursor | null {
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
  | { readonly kind: 'prev-next'; readonly after: ShipmentCursor | null; readonly limit: number };

interface Parsed {
  readonly filter: ShipmentListFilter;
  readonly search: string | null;
  readonly sort: ShipmentSort;
  readonly paging: Paging;
}

function parse(input: ShipmentListInput): Result<Parsed, ReadFailure> {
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
  // Previous/Next: asked for by a cursor or a limit; it walks newest payment first only.
  const prevNext = input.cursor !== undefined || input.limit !== undefined;
  let after: ShipmentCursor | null = null;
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
  const key = oneOf('sort', input.sort, SHIPMENT_SORT_KEYS) ?? 'paid';
  const direction = oneOf('direction', input.direction, ['asc', 'desc'] as const) ?? 'desc';
  const stage = oneOf('stage', input.stage, SHIPMENT_STAGES);
  const deliveryMethod = oneOf('deliveryMethod', input.deliveryMethod, DELIVERY_METHODS);
  const attention = oneOf('attention', input.attention, ATTENTION);
  const cancelKind = oneOf('cancelKind', input.cancelKind, CANCEL_KINDS);
  const costOverCap = oneOf('costOverCap', input.costOverCap, ['true'] as const) !== null;
  const courier = oneOf('courier', input.courier, COURIER_TABS);
  const pickup = oneOf('pickup', input.pickup, PICKUP_TABS);

  let reference: string | null = null;
  let orderReference: ParsedOrderReference | null = null;
  let trackingRef: string | null = null;
  if (input.q !== undefined) {
    const text = typeof input.q === 'string' ? input.q.trim() : '';
    const id = parseId(text.toLowerCase());
    // Matched, never echoed or logged. An id-shaped text is read as an id.
    // A text that starts with the MP prefix is an order reference even where it also looks like a
    // tracking reference; a bare code is read as the tracking reference the seller typed.
    const typed = parseOrderReference(text);
    if (id.ok) reference = id.value;
    else if (typed !== null && /^MP[\s-]/iu.test(text)) orderReference = typed;
    else if (TRACKING.test(text)) trackingRef = text;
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
  const range = (fromPath: string, toPath: string, from: unknown, to: unknown) => {
    const start = instant(fromPath, from);
    const end = instant(toPath, to);
    if (start !== null && end !== null && Temporal.Instant.compare(start, end) >= 0) {
      fields.push({ path: toPath, code: 'range' });
    }
    return [start, end] as const;
  };
  const [paidFrom, paidTo] = range('paidFrom', 'paidTo', input.paidFrom, input.paidTo);
  const [shippedFrom, shippedTo] = range(
    'shippedFrom',
    'shippedTo',
    input.shippedFrom,
    input.shippedTo,
  );
  if (fields.length === 0 && !prevNext && page * pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    filter: {
      ids: null,
      stage,
      reference,
      orderReference,
      trackingRef,
      deliveryMethod,
      attention,
      ...(costOverCap ? { costOverCap: true } : {}),
      ...(courier === null ? {} : { courier }),
      ...(pickup === null ? {} : { pickup }),
      cancelKind,
      fleet,
      sellerId,
      paidFrom,
      paidTo,
      shippedFrom,
      shippedTo,
      parties: null,
    },
    search,
    sort: prevNext ? { key: 'paid', direction: 'desc' } : { key, direction },
    paging: prevNext ? { kind: 'prev-next', after, limit } : { kind: 'pages', page, pageSize },
  });
}

/**
 * The seller orders of the Market's paid orders for the admin Shipments list: one page with its
 * total and the per-stage counts, then the store and customer names and the carrier progress
 * (advisory: one batched call each, in parallel, after the read unit has closed; a refusal or a
 * failure leaves its fields null and never fails the list). The search is
 * resolved by the owning modules before the read unit and fails closed, as on the Orders list.
 */
export async function listShipments(
  deps: AdminShipmentListDependencies,
  context: CallContext,
  input: ShipmentListInput,
  scope: ListScope = {},
): Promise<Result<ShipmentListPage, ReadFailure>> {
  const parsed = parse(input ?? {});
  if (!parsed.ok) return parsed;
  const { sort, paging } = parsed.value;
  const orders = input?.orderFilter ?? null;
  // An export's selected rows narrow the list's own filter (an AND).
  let filter = { ...parsed.value.filter, ids: scope.ids ?? null };
  let searchCapped = false;
  let searchScope: ShipmentListPage['searchScope'] = null;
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
        msg: 'ordering.admin-shipment-search.lookup-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'ordering.search-unavailable' });
    }
  }
  const read = await deps.unitOfWork.run<
    {
      readonly records: readonly ShipmentListRecord[];
      readonly total: number | null;
      readonly nextCursor: string | null;
      readonly counts: ShipmentListPage['counts'];
    },
    ReadFailure
  >(
    context.market,
    async () => {
      if (paging.kind === 'prev-next') {
        // One row more than asked tells whether a next page exists.
        const [rows, counts] = await Promise.all([
          deps.shipments.page(
            context.market,
            filter,
            sort,
            0,
            paging.limit + 1,
            paging.after,
            orders,
          ),
          scope.skipCounts === true
            ? Promise.resolve(NO_SHIPMENT_COUNTS)
            : deps.shipments.countByStage(context.market),
        ]);
        const records = rows.slice(0, paging.limit);
        const last = records[records.length - 1];
        const nextCursor =
          rows.length > paging.limit && last !== undefined
            ? encodeShipmentCursor({ paidAt: last.paidAt, sellerOrderId: last.sellerOrderId })
            : null;
        return ok({ records, total: null, nextCursor, counts });
      }
      const { page, pageSize } = paging;
      const [records, counts] = await Promise.all([
        deps.shipments.page(
          context.market,
          filter,
          sort,
          (page - 1) * pageSize,
          pageSize,
          null,
          orders,
        ),
        deps.shipments.countByStage(context.market),
      ]);
      // A tab with no other filter has its count already; only a narrower filter counts again.
      const total =
        (orders === null ? tabTotal(filter, counts) : null) ??
        (await deps.shipments.count(context.market, filter, orders));
      return ok({ records, total, nextCursor: null, counts });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { records } = read.value;
  const sellerOrderIds = [...new Set(records.map((r) => r.sellerOrderId))];
  // The ready grace is read only when the page holds a pickup the automatic cancel applies to, and
  // only while refunds are on (the deadline job does nothing otherwise).
  const waitingPickup = records.some(
    (r) => r.autoCancelApplies && r.deliveryMethod === 'pickup' && shipmentStage(r) === 'ready',
  );
  const askRules = waitingPickup && deps.policy.refundsEnabled(context.market);
  const [storeAnswer, customerAnswer, progressAnswer, rulesAnswer] =
    records.length === 0
      ? [undefined, undefined, undefined, undefined]
      : await Promise.allSettled([
          deps.labels.storeNamesOf(context, [...new Set(records.map((r) => r.sellerId))]),
          deps.labels.customersOf(context, [...new Set(records.map((r) => r.accountId))]),
          deps.carrierProgress.progressOf(context, sellerOrderIds),
          askRules ? deps.policy.acceptanceRules(context) : Promise.resolve(null),
        ]);
  const rules =
    rulesAnswer === undefined || !askRules
      ? null
      : (settled(context, 'acceptance-rules', rulesAnswer) ?? null);
  const storeNames =
    storeAnswer === undefined ? undefined : settled(context, 'store-names', storeAnswer);
  const customers =
    customerAnswer === undefined ? undefined : settled(context, 'customers', customerAnswer);
  const progress: CarrierProgressAnswer | undefined =
    progressAnswer === undefined
      ? { available: true, progress: new Map<Id<'SellerOrder'>, ShipmentCarrierProgress>() }
      : settled(context, 'carrier-progress', progressAnswer);
  // Only what was asked for: an id the answer adds is never shown.
  const progressOf = (record: (typeof records)[number]): ShipmentCarrierProgress | null => {
    const found = progress?.available === true ? progress.progress.get(record.sellerOrderId) : null;
    if (found === undefined || found === null) return null;
    // The part may be over (delivered by hand, cancelled) before its courier says so: not late.
    const over = record.cancelledAt !== null || record.fulfilment === 'delivered';
    return over ? { ...found, delay: null } : found;
  };
  return ok({
    rows: records.map((record) => ({
      ...record,
      stage: shipmentStage(record),
      storeName: storeNames?.get(record.sellerId) ?? null,
      customer: customers?.get(record.accountId) ?? null,
      carrierProgress: progressOf(record),
      // A ready pickup only (never one refunded in full: nothing is left to collect).
      collectBy:
        rules === null || !record.autoCancelApplies || shipmentStage(record) !== 'ready'
          ? null
          : collectDeadlineOf(record, rules.readyGraceHours),
      actions: shipmentRowActions(record),
    })),
    counts: read.value.counts,
    total: read.value.total,
    page: paging.kind === 'pages' ? paging.page : null,
    pageSize: paging.kind === 'pages' ? paging.pageSize : paging.limit,
    nextCursor: read.value.nextCursor,
    searchCapped,
    searchScope,
    carrierProgressAvailable: progress?.available === true,
  });
}

/**
 * The total of a filter that is only a tab (a stage, `attention=any`, or nothing), read from the
 * tab counts; null when the filter narrows further and must be counted.
 */
export function tabTotal(
  filter: ShipmentListFilter,
  counts: ShipmentListPage['counts'],
): number | null {
  const { stage, attention, costOverCap, courier, pickup, ...rest } = filter;
  if (Object.values(rest).some((value) => value !== null)) return null;
  if (pickup != null) {
    return stage === null && attention === null && costOverCap !== true && courier == null
      ? counts.pickup[pickup]
      : null;
  }
  if (courier != null) {
    return stage === null && attention === null && costOverCap !== true
      ? counts.courier[courier]
      : null;
  }
  if (costOverCap === true) return stage === null && attention === null ? counts.costOverCap : null;
  if (stage === null && attention === null) return allShipments(counts);
  if (stage === null && attention === 'any') return counts.attention;
  if (attention !== null) return null;
  switch (stage) {
    case 'awaiting-acceptance':
      return counts.awaitingAcceptance;
    case 'to-prepare':
      return counts.toPrepare;
    case 'ready':
      return counts.ready;
    case 'shipped':
      return counts.shipped;
    case 'delivered':
      return counts.delivered;
    case 'cancelled':
      return counts.cancelled;
    case 'refunded':
      return counts.refunded;
    default:
      return null;
  }
}
