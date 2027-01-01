import { MAX_PAGED_ROWS } from '../../../platform/list-query';
import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { Fulfilment, OrderStatus, OrderState, PaymentState, ShipTo } from '../domain/order';
import { CANCEL_KINDS } from '../domain/order';
import { DELIVERY_METHODS, type DeliveryAttention } from '../domain/delivery-method';
import { collectDeadlineOf } from '../domain/acceptance';
import { fulfilmentStage, ORDER_STAGES, type OrderStageCounts } from '../domain/fulfilment-stage';
import {
  adminOrderView,
  orderView,
  type AdminOrderPageRow,
  type AdminOrderPageView,
  type AdminOrderPartView,
  type AdminOrderView,
  type LabelledAdminOrderView,
  type LabelledOrderView,
  type LabelledOwnOrderView,
  type OrderStatusCounts,
  type OrderPageView,
  type OrderView,
  type OwnOrderView,
  type OwnTrackingLinkView,
} from '../domain/order-views';
import { deliveryDelaysOf } from './delivery-delays';
import type { OrderingDependencies } from './checkout-flow';
import { labelAdminOrders, labelOwnOrders } from './order-labels';
import type { OrderFilter, OrderPage, OrderSort } from './ports/order.repository';
import { parseOrderReferenceMatch, type OrderReferenceMatch } from '../domain/order-reference';
import { collectDeadlinesOf } from './collect-deadline-flow';
import { openPickupCodes, storedPickupCodes } from './pickup-flow';

export type ReadFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'access.denied' }
  | { readonly code: 'ordering.search-unavailable' }
  | { readonly code: 'ordering.order-not-found' };

/**
 * What an export adds to an admin Sales list read: the selected rows (`ids`, an AND beside the
 * filter) and, on its Previous/Next pages, no tab counts (`skipCounts`: the file never shows them,
 * so they are answered as zeros instead of being read on every page).
 */
export interface ListScope {
  readonly ids?: readonly string[] | null;
  readonly skipCounts?: boolean;
}

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
const STATUSES: readonly OrderStatus[] = ['pending-payment', 'confirmed', 'cancelled'];

/** A page cursor is `<created-at ms>.<order id>`: opaque to callers, checked on the way in. */
export const encodeCursor = (createdAt: Temporal.Instant, id: string): string =>
  `${createdAt.epochMilliseconds}.${id}`;

function decodeCursor(value: string): OrderPage['after'] | undefined {
  const match = /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value);
  const id = match === null ? null : parseId<'Order'>(match[2]!);
  if (match === null || id === null || !id.ok) return undefined;
  return { createdAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])), id: id.value };
}

export interface ListInput {
  readonly limit?: unknown;
  readonly cursor?: unknown;
  readonly status?: unknown;
  /** Admin only: an order id or a seller order id (the reference in the emails), exact. */
  readonly q?: unknown;
  /**
   * Admin only: free text of 2 to 80 characters, matched against the customer's name and the
   * store's public name (each owner module answers which accounts and sellers match). Needs
   * `identity.customer-account.view` to reach customer names; without it only store names match.
   * An order matches when its customer or any of its sellers does.
   */
  readonly search?: unknown;
  /**
   * Admin only. With `page` the list answers an offset page with its total (the page-number
   * mode of the List paging setting); without it, the cursor page.
   */
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  /**
   * With `page`: `pages` (page numbers and the total, the default) or `prev-next` (Previous and
   * Next, no count: the answer says `hasNext`). The panel sends the Market's "List paging" setting.
   */
  readonly paging?: unknown;
  readonly paymentState?: unknown;
  readonly sellerId?: unknown;
  /** Admin only: the orders of one customer account (the customer page's Orders tab). */
  readonly accountId?: unknown;
  readonly fulfilment?: unknown;
  /**
   * Admin only: an Orders chip or group (`ORDER_STAGES`: needs-action, in-progress, closed,
   * awaiting-acceptance, pickup-waiting, courier-problems, awaiting-payment, to-prepare, ready,
   * shipped, delivered, cancelled, refunded). An open one keeps an order with at least one part in
   * the stage; a closed one only an order whose parts are all closed.
   */
  readonly stage?: unknown;
  /**
   * Admin only, each a condition on ONE part (met together with `sellerId`, `fulfilment` and the
   * stage by a single part): the part's delivery method; `any` or one attention code; who
   * cancelled it; when it was paid and shipped (ISO instants, at or after `...From`, before `...To`).
   */
  readonly deliveryMethod?: unknown;
  readonly attention?: unknown;
  readonly cancelKind?: unknown;
  readonly paidFrom?: unknown;
  readonly paidTo?: unknown;
  readonly shippedFrom?: unknown;
  readonly shippedTo?: unknown;
  /** ISO instants: placed at or after `from`, before `to`. */
  readonly from?: unknown;
  readonly to?: unknown;
}

export { MAX_PAGED_ROWS };
const PAYMENT_STATES: readonly PaymentState[] = ['none', 'authorised', 'captured', 'voided'];
const FULFILMENTS: readonly Fulfilment[] = ['to-ship', 'shipped', 'delivered'];
const SORT_KEYS: readonly OrderSort['key'][] = ['created', 'total', 'accept-by', 'ready'];
const ATTENTIONS: readonly (DeliveryAttention | 'any')[] = [
  'any',
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
];

/** The search text's length bounds, in characters after trimming. */
export const MIN_SEARCH_LENGTH = 2;
export const MAX_SEARCH_LENGTH = 80;

function pageOf(
  input: ListInput,
  allowFilters: boolean,
): Result<{ page: OrderPage; filter: OrderFilter; search: string | null }, ReadFailure> {
  const fields: { path: string; code: string }[] = [];
  let limit = DEFAULT_PAGE_SIZE;
  if (input.limit !== undefined) {
    if (
      typeof input.limit === 'number' &&
      Number.isSafeInteger(input.limit) &&
      input.limit >= 1 &&
      input.limit <= MAX_PAGE_SIZE
    ) {
      limit = input.limit;
    } else fields.push({ path: 'limit', code: 'range' });
  }
  let after: OrderPage['after'] = null;
  if (input.cursor !== undefined) {
    const decoded = typeof input.cursor === 'string' ? decodeCursor(input.cursor) : undefined;
    if (decoded === undefined) fields.push({ path: 'cursor', code: 'format' });
    else after = decoded;
  }
  let status: OrderStatus | null = null;
  if (input.status !== undefined) {
    if (allowFilters && STATUSES.includes(input.status as OrderStatus)) {
      status = input.status as OrderStatus;
    } else fields.push({ path: 'status', code: 'value' });
  }
  let reference: OrderReferenceMatch | null = null;
  if (input.q !== undefined) {
    // An id of the right shape or an order reference (MP-XXXX-XXXX, seller part optional), as
    // typed; the parsed copy is matched, never echoed.
    const parsed = parseOrderReferenceMatch(input.q);
    if (allowFilters && parsed !== null) reference = parsed;
    else fields.push({ path: 'q', code: 'format' });
  }
  let search: string | null = null;
  if (input.search !== undefined) {
    const text = typeof input.search === 'string' ? input.search.trim() : null;
    if (
      allowFilters &&
      text !== null &&
      [...text].length >= MIN_SEARCH_LENGTH &&
      [...text].length <= MAX_SEARCH_LENGTH
    ) {
      search = text;
    } else fields.push({ path: 'search', code: 'length' });
  }
  let paymentState: PaymentState | null = null;
  if (input.paymentState !== undefined) {
    if (allowFilters && PAYMENT_STATES.includes(input.paymentState as PaymentState)) {
      paymentState = input.paymentState as PaymentState;
    } else fields.push({ path: 'paymentState', code: 'value' });
  }
  let fulfilment: Fulfilment | null = null;
  if (input.fulfilment !== undefined) {
    if (allowFilters && FULFILMENTS.includes(input.fulfilment as Fulfilment)) {
      fulfilment = input.fulfilment as Fulfilment;
    } else fields.push({ path: 'fulfilment', code: 'value' });
  }
  const oneOf = <T extends string>(path: string, value: unknown, list: readonly T[]): T | null => {
    if (value === undefined) return null;
    if (allowFilters && list.includes(value as T)) return value as T;
    fields.push({ path, code: 'value' });
    return null;
  };
  const stage = oneOf('stage', input.stage, ORDER_STAGES);
  const deliveryMethod = oneOf('deliveryMethod', input.deliveryMethod, DELIVERY_METHODS);
  const attention = oneOf('attention', input.attention, ATTENTIONS);
  const cancelKind = oneOf('cancelKind', input.cancelKind, CANCEL_KINDS);
  let sellerId: Id<'Seller'> | null = null;
  if (input.sellerId !== undefined) {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (allowFilters && parsed !== null && parsed.ok) sellerId = parsed.value;
    else fields.push({ path: 'sellerId', code: 'format' });
  }
  let accountId: Id<'Account'> | null = null;
  if (input.accountId !== undefined) {
    const parsed = typeof input.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
    if (allowFilters && parsed !== null && parsed.ok) accountId = parsed.value;
    else fields.push({ path: 'accountId', code: 'format' });
  }
  const instant = (path: string, value: unknown): Temporal.Instant | null => {
    if (value === undefined) return null;
    try {
      if (allowFilters && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        return Temporal.Instant.from(value);
      }
    } catch {
      // falls through to the refusal below
    }
    fields.push({ path, code: 'format' });
    return null;
  };
  const from = instant('from', input.from);
  const to = instant('to', input.to);
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  const span = (fromPath: string, toPath: string) => {
    const start = instant(fromPath, input[fromPath as keyof ListInput]);
    const end = instant(toPath, input[toPath as keyof ListInput]);
    if (start !== null && end !== null && Temporal.Instant.compare(start, end) >= 0) {
      fields.push({ path: toPath, code: 'range' });
    }
    return [start, end] as const;
  };
  const [paidFrom, paidTo] = span('paidFrom', 'paidTo');
  const [shippedFrom, shippedTo] = span('shippedFrom', 'shippedTo');
  return fields.length > 0
    ? err({ code: 'validation.failed', fields })
    : ok({
        page: { limit, after },
        filter: {
          status,
          reference,
          paymentState,
          sellerId,
          fulfilment,
          stage,
          deliveryMethod,
          attention,
          cancelKind,
          paidFrom,
          paidTo,
          shippedFrom,
          shippedTo,
          accountId,
          from,
          to,
          parties: null,
        },
        search,
      });
}

/**
 * The Orders list's own filter, checked, for a reader that narrows another list by it (the parts
 * export of the Orders list). Free text (`q`, `search`) is left out: that list resolves its own.
 */
export function parseOrderListFilter(input: ListInput): Result<OrderFilter, ReadFailure> {
  const parsed = pageOf({ ...input, q: undefined, search: undefined }, true);
  return parsed.ok ? ok(parsed.value.filter) : parsed;
}

interface OffsetRequest {
  readonly page: number;
  readonly pageSize: number;
  readonly sort: OrderSort;
  readonly paging: 'pages' | 'prev-next';
}

/** The offset-page request of a list input, or null when the caller asked for the cursor page. */
function offsetOf(input: ListInput): Result<OffsetRequest | null, ReadFailure> {
  if (input.page === undefined) {
    const stray = (['pageSize', 'sort', 'direction', 'paging'] as const).filter(
      (k) => input[k] !== undefined,
    );
    return stray.length === 0
      ? ok(null)
      : err({
          code: 'validation.failed',
          fields: stray.map((path) => ({ path, code: 'needs-page' })),
        });
  }
  const fields: { path: string; code: string }[] = [];
  const whole = (value: unknown, min: number, max: number): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
      ? value
      : null;
  const page = whole(input.page, 1, MAX_PAGED_ROWS);
  if (page === null) fields.push({ path: 'page', code: 'range' });
  // A page number and a cursor are two ways to say where to start; asking for both is refused.
  for (const path of ['cursor', 'limit'] as const) {
    if (input[path] !== undefined) fields.push({ path, code: 'with-page' });
  }
  let pageSize = DEFAULT_PAGE_SIZE;
  if (input.pageSize !== undefined) {
    const given = whole(input.pageSize, 1, MAX_PAGE_SIZE);
    if (given === null) fields.push({ path: 'pageSize', code: 'range' });
    else pageSize = given;
  }
  let key: OrderSort['key'] = 'created';
  if (input.sort !== undefined) {
    if (SORT_KEYS.includes(input.sort as OrderSort['key'])) key = input.sort as OrderSort['key'];
    else fields.push({ path: 'sort', code: 'value' });
  }
  let direction: OrderSort['direction'] = 'desc';
  if (input.direction !== undefined) {
    if (input.direction === 'asc' || input.direction === 'desc') direction = input.direction;
    else fields.push({ path: 'direction', code: 'value' });
  }
  let paging: OffsetRequest['paging'] = 'pages';
  if (input.paging !== undefined) {
    if (input.paging === 'pages' || input.paging === 'prev-next') paging = input.paging;
    else fields.push({ path: 'paging', code: 'value' });
  }
  if (page !== null && fields.length === 0 && page * pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  return fields.length > 0 || page === null
    ? err({ code: 'validation.failed', fields })
    : ok({ page, pageSize, sort: { key, direction }, paging });
}

function cut<T extends { orderId: Id<'Order'>; createdAt: Temporal.Instant }>(
  rows: readonly T[],
  limit: number,
): OrderPageView<T> {
  const orders = rows.slice(0, limit);
  const last = orders[orders.length - 1];
  return {
    orders,
    nextCursor:
      rows.length > limit && last !== undefined ? encodeCursor(last.createdAt, last.orderId) : null,
  };
}

export const parseOrderId = (value: unknown): Result<Id<'Order'>, ReadFailure> => {
  const parsed = typeof value === 'string' ? parseId<'Order'>(value) : null;
  return parsed !== null && parsed.ok
    ? ok(parsed.value)
    : err({ code: 'validation.failed', fields: [{ path: 'orderId', code: 'format' }] });
};

const logger = new Logger('OrderShipTo');

/**
 * Opens an order's sealed delivery address. None recorded, or the account's key destroyed
 * (erasure), is null: the order stays readable without it. A copy that fails its integrity check
 * is logged as a code with the order's ids only and answered as null, so a seller's shipment that
 * was already saved never comes back as an error.
 */
export async function openShipTo(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  sealed: string | null,
): Promise<ShipTo | null> {
  if (sealed === null) return null;
  try {
    const opened = await deps.shipTo.open(context.market, accountId, sealed);
    return opened.ok ? opened.value : null;
  } catch (error) {
    logger.error({
      msg: 'ordering.ship-to-unreadable',
      errorName: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}

/**
 * The carrier tracking links of the shipped parts of the buyer's own order, asked of shipping
 * under the buyer's context. Called after the read unit. A failure is no link, never an error:
 * the page works without one. Only an https link is passed on.
 */
async function trackingLinksOf(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<readonly OwnTrackingLinkView[]> {
  const shipped = order.sellerOrders.filter(
    (seller) => seller.fulfilment === 'shipped' && seller.carrier !== null,
  );
  if (order.status !== 'confirmed' || shipped.length === 0) return [];
  try {
    const found = await deps.shipping.carrierTrackingLinks(
      context,
      order.id,
      shipped.map((seller) => seller.id),
    );
    if (!found.ok) return [];
    return shipped.flatMap((seller) => {
      const url = found.value.get(seller.id);
      return url === undefined || !url.startsWith('https://')
        ? []
        : [{ sellerOrderId: seller.id, sellerId: seller.sellerId, url }];
    });
  } catch {
    return [];
  }
}

/**
 * The customer's own order, with its delivery address and the names of its products and stores.
 * Unknown and foreign are one answer.
 */
export async function viewOwnOrder(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: { readonly orderId: unknown },
): Promise<Result<LabelledOwnOrderView, ReadFailure>> {
  const orderId = parseOrderId(input?.orderId);
  if (!orderId.ok) return orderId;
  const read = await deps.unitOfWork.run<
    { readonly order: OrderState; readonly stored: Awaited<ReturnType<typeof storedPickupCodes>> },
    ReadFailure
  >(
    context.market,
    async () => {
      const order = await deps.orders.findOwn(context.market, orderId.value, accountId);
      return order === null
        ? err({ code: 'ordering.order-not-found' } as const)
        : ok({ order, stored: await storedPickupCodes(deps, context.market, order) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { order, stored } = read.value;
  const deadlines = await collectDeadlinesOf(deps, context, order.id, order.sellerOrders);
  const delays =
    order.status === 'confirmed'
      ? await deliveryDelaysOf(deps, context, order.id, order.sellerOrders)
      : new Map<string, never>();
  const own: OwnOrderView = {
    ...orderView(order),
    shipTo: await openShipTo(deps, context, accountId, order.shipToSealed),
    // The buyer's own codes, opened after the unit: only this view ever shows one.
    pickupCodes: await openPickupCodes(deps, context, accountId, order, stored),
    pickupDeadlines: order.sellerOrders.flatMap((part) => {
      const collectBy = deadlines.get(part.id);
      return collectBy === undefined ? [] : [{ sellerId: part.sellerId, collectBy }];
    }),
    trackingLinks: await trackingLinksOf(deps, context, order),
    deliveryDelays: order.sellerOrders.flatMap((part) => {
      const delay = delays.get(part.id);
      return delay === undefined
        ? []
        : [{ sellerOrderId: part.id, sellerId: part.sellerId, ...delay }];
    }),
  };
  const [labelled] = await labelOwnOrders(deps.labels, context, [own]);
  return ok(labelled!);
}

/** The customer's own orders, newest first, with the names of their products and stores. */
export async function listOwnOrders(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: ListInput,
): Promise<Result<OrderPageView<LabelledOrderView>, ReadFailure>> {
  const parsed = pageOf(input ?? {}, false);
  if (!parsed.ok) return parsed;
  const { page } = parsed.value;
  const read = await deps.unitOfWork.run<OrderPageView<OrderView>, ReadFailure>(
    context.market,
    async () => {
      const rows = await deps.orders.listOwn(context.market, accountId, {
        ...page,
        limit: page.limit + 1,
      });
      return ok(cut(rows.map(orderView), page.limit));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok({
    orders: await labelOwnOrders(deps.labels, context, read.value.orders),
    nextCursor: read.value.nextCursor,
  });
}

export async function viewAnyOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown },
): Promise<Result<LabelledAdminOrderView, ReadFailure>> {
  const orderId = parseOrderId(input?.orderId);
  if (!orderId.ok) return orderId;
  const read = await deps.unitOfWork.run<AdminOrderView, ReadFailure>(
    context.market,
    async () => {
      const order = await deps.orders.findById(context.market, orderId.value);
      return order === null
        ? err({ code: 'ordering.order-not-found' } as const)
        : ok(adminOrderView(order));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const [labelled] = await labelAdminOrders(deps.labels, context, [read.value]);
  return ok(labelled!);
}

type PartFacts = Awaited<ReturnType<OrderingDependencies['orders']['partFactsOf']>>;

/**
 * Each order's parts (Sellers column) and its nearest open deadline. The ready grace is read only
 * when the page holds a ready pickup the automatic cancel applies to, and only while refunds are on
 * (the deadline job does nothing otherwise); a refusal or failure leaves `collectBy` null and never
 * fails the list (advisory, as the Shipments list).
 */
async function withParts(
  deps: OrderingDependencies,
  context: CallContext,
  orders: readonly LabelledAdminOrderView[],
  facts: PartFacts,
): Promise<readonly AdminOrderPageRow[]> {
  const stageOf = (part: LabelledAdminOrderView['sellerOrders'][number], paid: boolean) =>
    paid
      ? fulfilmentStage({
          fulfilment: part.fulfilment,
          acceptedAt: part.acceptedAt,
          readyAt: part.readyAt,
          cancelledAt: part.cancelledAt,
          refundedInFull: facts.get(part.sellerOrderId)?.refundedInFull ?? false,
        })
      : null;
  const waitingPickup = orders.some((order) =>
    order.sellerOrders.some(
      (part) =>
        facts.get(part.sellerOrderId)?.autoCancelApplies === true &&
        part.deliveryMethod === 'pickup' &&
        stageOf(part, order.confirmedAt !== null) === 'ready',
    ),
  );
  let graceHours: number | null = null;
  if (waitingPickup && deps.policy.refundsEnabled(context.market)) {
    try {
      graceHours = (await deps.policy.acceptanceRules(context))?.readyGraceHours ?? null;
    } catch {
      logger.warn({
        msg: 'ordering.admin-order-list.acceptance-rules-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
  }
  return orders.map((order) => {
    const paid = order.confirmedAt !== null;
    const parts: AdminOrderPartView[] = order.sellerOrders.map((part) => {
      const stage = stageOf(part, paid);
      return {
        sellerOrderId: part.sellerOrderId,
        reference: part.reference,
        sellerId: part.sellerId,
        storeName: part.storeName,
        stage,
        deliveryMethod: part.deliveryMethod,
        deliveryAttention: part.deliveryAttention,
        costOverCap: facts.get(part.sellerOrderId)?.costOverCap ?? false,
        acceptBy: stage === 'awaiting-acceptance' ? part.acceptBy : null,
        collectBy:
          graceHours === null ||
          stage !== 'ready' ||
          facts.get(part.sellerOrderId)?.autoCancelApplies !== true
            ? null
            : collectDeadlineOf(part, graceHours),
      };
    });
    const open = parts.flatMap((part) => [part.acceptBy, part.collectBy]).filter((t) => t !== null);
    const nextDeadline =
      open.length === 0
        ? null
        : open.reduce((a, b) => (Temporal.Instant.compare(a, b) <= 0 ? a : b));
    return { ...order, parts, nextDeadline };
  });
}

export async function listAllOrders(
  deps: OrderingDependencies,
  context: CallContext,
  input: ListInput,
): Promise<Result<AdminOrderPageView, ReadFailure>> {
  const parsed = pageOf(input ?? {}, true);
  if (!parsed.ok) return parsed;
  const offset = offsetOf(input ?? {});
  if (!offset.ok) return offset;
  const { page } = parsed.value;
  const request = offset.value;
  // The search is resolved by the owning modules before the read unit (no facade call inside a
  // unit). It fails closed: rows are never shown unfiltered when the search could not run.
  let filter = parsed.value.filter;
  let searchCapped = false;
  let searchScope: 'customers-and-stores' | 'stores' | null = null;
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
        msg: 'ordering.admin-order-search.lookup-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'ordering.search-unavailable' });
    }
  }
  const read = await deps.unitOfWork.run<
    {
      readonly rows: OrderPageView<AdminOrderView>;
      readonly counts: OrderStatusCounts;
      readonly stages: OrderStageCounts;
      readonly facts: PartFacts;
      readonly total: number | null;
      readonly hasNext: boolean;
    },
    ReadFailure
  >(
    context.market,
    async () => {
      const [counts, stages] = await Promise.all([
        deps.orders.countAll(context.market),
        deps.orders.countStages(context.market),
      ]);
      if (request !== null) {
        // Previous and Next reads one extra row and never counts (a count over a large list is what
        // that mode avoids).
        const prevNext = request.paging === 'prev-next';
        const [read, total] = await Promise.all([
          deps.orders.pageAll(
            context.market,
            filter,
            request.sort,
            (request.page - 1) * request.pageSize,
            prevNext ? request.pageSize + 1 : request.pageSize,
          ),
          prevNext ? Promise.resolve(null) : deps.orders.countMatching(context.market, filter),
        ]);
        const rows = prevNext ? read.slice(0, request.pageSize) : read;
        return ok({
          rows: { orders: rows.map(adminOrderView), nextCursor: null },
          counts,
          stages,
          facts: await deps.orders.partFactsOf(
            context.market,
            rows.map((order) => order.id),
          ),
          total,
          hasNext: prevNext
            ? read.length > request.pageSize && request.page * request.pageSize < MAX_PAGED_ROWS
            : request.page * request.pageSize < Math.min(total ?? 0, MAX_PAGED_ROWS),
        });
      }
      const rows = await deps.orders.listAll(context.market, filter, {
        ...page,
        limit: page.limit + 1,
      });
      const cutRows = cut(rows.map(adminOrderView), page.limit);
      return ok({
        rows: cutRows,
        counts,
        stages,
        facts: await deps.orders.partFactsOf(
          context.market,
          cutRows.orders.map((order) => order.orderId),
        ),
        total: null,
        hasNext: cutRows.nextCursor !== null,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const labelled = await labelAdminOrders(deps.labels, context, read.value.rows.orders);
  return ok({
    orders: await withParts(deps, context, labelled, read.value.facts),
    nextCursor: read.value.rows.nextCursor,
    counts: read.value.counts,
    stages: read.value.stages,
    paging:
      request === null
        ? null
        : {
            mode: request.paging,
            total: read.value.total,
            page: request.page,
            pageSize: request.pageSize,
            hasNext: read.value.hasNext,
          },
    searchCapped,
    searchScope,
  });
}
