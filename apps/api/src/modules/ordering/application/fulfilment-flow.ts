import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import {
  SELLER_ORDER_EVENT_VERSION,
  SellerOrderAccepted,
  SellerOrderReady,
} from '../domain/events';
import {
  acceptSellerOrder,
  markCollected,
  markDelivered,
  markReady,
  type Fulfilment,
} from '../domain/order';
import {
  hashesMatch,
  parsePickupCode,
  pickupStatusOf,
  type PickupStatus,
} from '../domain/pickup-code';
import { sellerOrderRefundView } from '../domain/refund-views';
import type { Refund } from '../domain/refund';
import {
  sellerOrderDetailView,
  type LabelledSellerOrderPageView,
  type LabelledSellerOrderShipView,
  type SellerOrderCounts,
  type SellerOrderDetailView,
  type SellerOrderPageView,
} from '../domain/order-views';
import type { OrderingDependencies } from './checkout-flow';
import { readStepDeadlines, type StepDeadlines } from './store-deadlines-flow';
import { deliveredEvent } from './delivery-event';
import { labelSellerOrders, settled } from './order-labels';
import {
  SELLER_LIST_STAGES,
  type SellerListStage,
  type SellerOrderPage,
  type SellerOrderRecord,
  type SellerOrderSort,
} from './ports/order.repository';
import { parseOrderReferenceMatch, type OrderReferenceMatch } from '../domain/order-reference';
import type { IssuedPickupCode } from './ports/pickup-code-vault';
import { awaitsHandover, pickupStatusFor } from './pickup-flow';
import { linesRefundedInFull, refundedInFull } from '../domain/refund';
import { sellerMaySeeShipTo } from '../domain/ship-to-retention';
import { collectDeadlineOf } from '../domain/acceptance';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_PAGED_ROWS, openShipTo } from './read-flow';

// The seller's side of an order once it is paid: see it and tell the platform it is ready; the
// platform books the delivery, the seller never delivers or names a carrier. The delivery is
// recorded from the carrier's progress, or, for an order the buyer collects in person, when the
// seller types the buyer's pickup code at the handover. The seller sees only the seller orders of its own shop. Inventory learns of a shipment
// from the worker (`recordShipments`), not from the seller's request. One seller order's page
// (view, ship, deliver) names the customer by their code for the shop and first name only, never
// the delivery address (owner decision 2026-11-17); the list does not name them.

const logger = new Logger('OrderingFulfilmentFlow');

/** A seller order's detail and the sealed address it is shipped to, read in one unit. */
interface Detailed {
  readonly view: SellerOrderDetailView;
  readonly record: Pick<
    SellerOrderRecord,
    'accountId' | 'shipToSealed' | 'sellerOrder' | 'orderId'
  >;
  /** For a ready pickup order not collected yet: the tries left and the lock, never the code. */
  readonly pickup?: PickupStatus | null;
}

export type FulfilmentFailure =
  | { readonly code: 'access.denied' }
  /** The deadline the step starts could not be worked out: nothing was written, try again. */
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'ordering.seller-order-not-found' }
  /** The seller order is not at the step the request needs (already shipped, not yet shipped). */
  | { readonly code: 'ordering.fulfilment-conflict' }
  /** Every unit of the seller order was refunded (an admin cancelled it): nothing to prepare. */
  | { readonly code: 'ordering.seller-order-refunded' }
  /** The seller has not accepted the order yet: accept it (or reject it) first. */
  | { readonly code: 'ordering.seller-order-not-accepted' }
  /** The pickup code typed was wrong; `attemptsLeft` tries remain before the order is locked. */
  | { readonly code: 'ordering.pickup-code-invalid'; readonly attemptsLeft: number }
  /** Too many wrong pickup codes: only the buyer asking for a new code opens the order again. */
  | { readonly code: 'ordering.pickup-code-locked' };

/** The seller of an authenticated seller session; null for any other actor (fail closed). */
export function sellerOf(context: CallContext): Id<'Seller'> | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'seller') return null;
  const parsed = typeof actor.sellerId === 'string' ? parseId<'Seller'>(actor.sellerId) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

export const parseSellerOrderId = (
  value: unknown,
): Result<Id<'SellerOrder'>, FulfilmentFailure> => {
  const parsed = typeof value === 'string' ? parseId<'SellerOrder'>(value) : null;
  return parsed !== null && parsed.ok
    ? ok(parsed.value)
    : err({ code: 'validation.failed', fields: [{ path: 'sellerOrderId', code: 'format' }] });
};

/** A page cursor is `<paid-at ms>.<seller order id>`: opaque to callers, checked on the way in. */
export const encodeSellerCursor = (confirmedAt: Temporal.Instant, id: string): string =>
  `${confirmedAt.epochMilliseconds}.${id}`;

function decodeSellerCursor(value: string): SellerOrderPage['after'] | undefined {
  const match = /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value);
  const id = match === null ? null : parseId<'SellerOrder'>(match[2]!);
  if (match === null || id === null || !id.ok) return undefined;
  return { confirmedAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])), id: id.value };
}

export interface SellerListInput {
  readonly limit?: unknown;
  readonly cursor?: unknown;
  /**
   * One fulfilment step (`to-ship`, `shipped`, `delivered`) or one accept-flow stage
   * (`awaiting-acceptance`, `preparing`, `ready`, `closed`).
   */
  readonly status?: unknown;
  /**
   * With `page` the list answers an offset page with its total (the page-number mode of the List
   * paging setting); without it, the cursor page. `pageSize`, `sort` and `direction` need `page`.
   */
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  /** A seller order id or its order id, exact (the reference in the order emails). */
  readonly q?: unknown;
  /** With `page`: `pages` (default, with the total) or `prev-next` (no count; `hasNext`). */
  readonly paging?: unknown;
  /** ISO instants: paid at or after `from`, before `to`. */
  readonly from?: unknown;
  readonly to?: unknown;
}

const SORT_KEYS: readonly SellerOrderSort['key'][] = ['paid', 'total'];

const instantOf = (
  fields: { path: string; code: string }[],
  path: 'from' | 'to',
  value: unknown,
): Temporal.Instant | null => {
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

/** The offset-page request of a seller list input, or null for the cursor page. */
function offsetRequest(
  input: SellerListInput,
  fields: { path: string; code: string }[],
): {
  page: number;
  pageSize: number;
  sort: SellerOrderSort;
  paging: 'pages' | 'prev-next';
} | null {
  if (input.page === undefined) {
    for (const path of ['pageSize', 'sort', 'direction', 'paging'] as const) {
      if (input[path] !== undefined) fields.push({ path, code: 'needs-page' });
    }
    return null;
  }
  const whole = (value: unknown, max: number): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max
      ? value
      : null;
  const page = whole(input.page, MAX_PAGED_ROWS);
  if (page === null) fields.push({ path: 'page', code: 'range' });
  // A page number and a cursor (or a limit) are two ways to say where to start.
  for (const path of ['cursor', 'limit'] as const) {
    if (input[path] !== undefined && !fields.some((field) => field.path === path)) {
      fields.push({ path, code: 'with-page' });
    }
  }
  let pageSize = DEFAULT_PAGE_SIZE;
  if (input.pageSize !== undefined) {
    const given = whole(input.pageSize, MAX_PAGE_SIZE);
    if (given === null) fields.push({ path: 'pageSize', code: 'range' });
    else pageSize = given;
  }
  let key: SellerOrderSort['key'] = 'paid';
  if (input.sort !== undefined) {
    if (SORT_KEYS.includes(input.sort as SellerOrderSort['key'])) {
      key = input.sort as SellerOrderSort['key'];
    } else fields.push({ path: 'sort', code: 'value' });
  }
  let direction: SellerOrderSort['direction'] = 'desc';
  if (input.direction !== undefined) {
    if (input.direction === 'asc' || input.direction === 'desc') direction = input.direction;
    else fields.push({ path: 'direction', code: 'value' });
  }
  let paging: 'pages' | 'prev-next' = 'pages';
  if (input.paging !== undefined) {
    if (input.paging === 'pages' || input.paging === 'prev-next') paging = input.paging;
    else fields.push({ path: 'paging', code: 'value' });
  }
  if (page !== null && fields.length === 0 && page * pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  return page === null ? null : { page, pageSize, sort: { key, direction }, paging };
}

const FULFILMENTS: readonly Fulfilment[] = ['to-ship', 'shipped', 'delivered'];

/** The seller's paid seller orders, newest payment first. */
export async function listSellerOrders(
  deps: OrderingDependencies,
  context: CallContext,
  input: SellerListInput,
): Promise<Result<LabelledSellerOrderPageView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  let limit = DEFAULT_PAGE_SIZE;
  if (input?.limit !== undefined) {
    if (
      typeof input.limit === 'number' &&
      Number.isSafeInteger(input.limit) &&
      input.limit >= 1 &&
      input.limit <= MAX_PAGE_SIZE
    ) {
      limit = input.limit;
    } else fields.push({ path: 'limit', code: 'range' });
  }
  let after: SellerOrderPage['after'] = null;
  if (input?.cursor !== undefined) {
    const decoded = typeof input.cursor === 'string' ? decodeSellerCursor(input.cursor) : undefined;
    if (decoded === undefined) fields.push({ path: 'cursor', code: 'format' });
    else after = decoded;
  }
  // The list's `status` filter: a fulfilment step, or one stage of the accept flow. The open
  // stages are parts of To ship; `closed` is the cancelled orders, which To ship leaves out.
  let fulfilment: Fulfilment | null = null;
  let stage: SellerListStage | null = null;
  if (input?.status !== undefined) {
    if (FULFILMENTS.includes(input.status as Fulfilment)) fulfilment = input.status as Fulfilment;
    else if (SELLER_LIST_STAGES.includes(input.status as SellerListStage)) {
      stage = input.status as SellerListStage;
      if (stage !== 'closed') fulfilment = 'to-ship';
    } else fields.push({ path: 'status', code: 'value' });
  }
  const from = instantOf(fields, 'from', input?.from);
  const to = instantOf(fields, 'to', input?.to);
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  let reference: OrderReferenceMatch | null = null;
  if (input?.q !== undefined) {
    // An id of the right shape or an order reference (MP-XXXX-XXXX, seller part optional), as
    // typed; the parsed copy is matched, never echoed.
    const parsed = parseOrderReferenceMatch(input.q);
    if (parsed !== null) reference = parsed;
    else fields.push({ path: 'q', code: 'format' });
  }
  const request = offsetRequest(input ?? {}, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const filter = { fulfilment, stage, reference, from, to };
  const read = await deps.unitOfWork.run<
    SellerOrderPageView & {
      readonly counts: SellerOrderCounts;
      readonly total: number | null;
      readonly hasNext: boolean;
    },
    FulfilmentFailure
  >(
    context.market,
    async () => {
      if (request !== null) {
        // Previous and Next reads one extra row and never counts.
        const prevNext = request.paging === 'prev-next';
        const [read, total] = await Promise.all([
          deps.orders.pageForSeller(
            context.market,
            sellerId,
            filter,
            request.sort,
            (request.page - 1) * request.pageSize,
            prevNext ? request.pageSize + 1 : request.pageSize,
          ),
          prevNext
            ? Promise.resolve(null)
            : deps.orders.countMatchingForSeller(context.market, sellerId, filter),
        ]);
        const records = prevNext ? read.slice(0, request.pageSize) : read;
        return ok({
          sellerOrders: records.map(sellerOrderDetailView),
          counts: await deps.orders.countForSeller(context.market, sellerId),
          nextCursor: null,
          total,
          hasNext: prevNext
            ? read.length > request.pageSize && request.page * request.pageSize < MAX_PAGED_ROWS
            : request.page * request.pageSize < Math.min(total ?? 0, MAX_PAGED_ROWS),
        });
      }
      const rows = await deps.orders.listForSeller(context.market, sellerId, filter, {
        limit: limit + 1,
        after,
      });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return ok({
        sellerOrders: page.map(sellerOrderDetailView),
        counts: await deps.orders.countForSeller(context.market, sellerId),
        nextCursor:
          rows.length > limit && last !== undefined
            ? encodeSellerCursor(last.confirmedAt, last.sellerOrder.id)
            : null,
        total: null,
        hasNext: rows.length > limit,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok({
    sellerOrders: await labelSellerOrders(deps.labels, context, read.value.sellerOrders),
    nextCursor: read.value.nextCursor,
    counts: read.value.counts,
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
  });
}

export async function viewSellerOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  return labelled(
    deps,
    context,
    await deps.unitOfWork.run<Detailed, FulfilmentFailure>(
      context.market,
      async () => {
        const record = await deps.orders.findForSeller(
          context.market,
          sellerId,
          sellerOrderId.value,
        );
        return record === null
          ? err({ code: 'ordering.seller-order-not-found' } as const)
          : ok({
              view: sellerOrderDetailView(record),
              record,
              pickup: await pickupStatusFor(deps, context.market, record.sellerOrder),
            });
      },
      { readOnly: true },
    ),
  );
}

/**
 * When the platform cancels a ready pickup its buyer has not collected (the Market's ready grace
 * after the ready mark), for the shop to see. Null for any other order, an order the automatic
 * cancel does not apply to (paid before it was switched on), while refunds are off (the deadline
 * job does nothing then) and when the rules or the flag cannot be read: advisory, it never fails the
 * order page (as the admin lists).
 */
async function collectByFor(
  deps: OrderingDependencies,
  context: CallContext,
  record: Pick<SellerOrderRecord, 'orderId' | 'sellerOrder'>,
): Promise<Temporal.Instant | null> {
  const sellerOrder = record.sellerOrder;
  if (!awaitsHandover(sellerOrder) || !deps.policy.refundsEnabled(context.market)) return null;
  try {
    // An order paid before the automatic cancel was switched on is never cancelled by it: it has
    // no deadline to show (the admin lists read the same flag).
    const facts = await deps.unitOfWork.run<
      Awaited<ReturnType<OrderingDependencies['orders']['partFactsOf']>>,
      never
    >(
      context.market,
      async () => ok(await deps.orders.partFactsOf(context.market, [record.orderId])),
      { readOnly: true },
    );
    if (!facts.ok || facts.value.get(sellerOrder.id)?.autoCancelApplies !== true) return null;
    const rules = await deps.policy.acceptanceRules(context);
    return rules === null ? null : collectDeadlineOf(sellerOrder, rules.readyGraceHours);
  } catch {
    logger.warn({
      msg: 'ordering.seller-order.collect-by-rules-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}

/**
 * The seller tells the platform that a paid seller order is ready. That is all the seller does:
 * it picks no delivery method and no provider and never delivers (owner decision). The buyer's
 * method and the fleet decide what happens next, in the subscriber of `SellerOrderReady`:
 * instant and same-day orders are booked with a carrier, a pickup waits for the buyer, a
 * scheduled order was booked once accepted. Ownership: only the session's own seller orders are
 * found (another shop's id answers exactly as an unknown one). Idempotent: a repeat answers the
 * current state and writes no second event.
 */
export async function markSellerOrderReady(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  const now = deps.clock.now();
  let outcome = 'ready';
  // A pickup order gets its code now, when it becomes ready (not when it is paid): the code
  // exists only while there is something to collect, and a paid order the shop never prepares
  // carries none. The code is made before the unit, because it uses the buyer's key; the unit
  // stores it with the ready time, once (a repeat finds the order ready and makes none).
  let issued: IssuedPickupCode | null = null;
  // When the platform cancels it if nobody collects it, by the store's own hours (ADR-0064).
  let deadlines: StepDeadlines | null = null;
  const peek = await deps.unitOfWork.run<SellerOrderRecord | null, FulfilmentFailure>(
    context.market,
    async () => ok(await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value)),
    { readOnly: true },
  );
  if (peek.ok && peek.value !== null && peek.value.sellerOrder.deliveryMethod === 'pickup') {
    if (
      peek.value.sellerOrder.readyAt === null &&
      peek.value.sellerOrder.acceptedAt !== null &&
      peek.value.sellerOrder.fulfilment === 'to-ship'
    ) {
      deadlines = await readStepDeadlines(deps, context, sellerId);
      const made = await deps.pickupVault.issue(
        context.market,
        peek.value.accountId,
        peek.value.sellerOrder.id,
      );
      if (!made.ok) {
        // The buyer's account was erased: there is nobody to collect it.
        logger.warn({
          msg: 'ordering.seller-order-ready',
          outcome: 'pickup-code-unavailable',
          sellerOrderId: sellerOrderId.value,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'ordering.fulfilment-conflict' });
      }
      issued = made.value;
    }
  }
  const done = await deps.unitOfWork.run<Detailed, FulfilmentFailure>(context.market, async () => {
    const record = await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value);
    if (record === null) {
      outcome = 'ordering.seller-order-not-found';
      return err({ code: 'ordering.seller-order-not-found' } as const);
    }
    const already = async (current: SellerOrderRecord) => {
      outcome = 'already-ready';
      return ok({
        view: sellerOrderDetailView(current),
        record: current,
        pickup: await pickupStatusFor(deps, context.market, current.sellerOrder),
      });
    };
    if (record.sellerOrder.readyAt !== null) return already(record);
    // An admin cancelled the order (BUG-017): final, whatever its refunds' state.
    if (record.sellerOrder.cancelledAt !== null) {
      outcome = 'ordering.seller-order-refunded';
      return err({ code: 'ordering.seller-order-refunded' } as const);
    }
    // The seller answers first (seller accept flow): an order waiting for acceptance is not
    // prepared, so it cannot be ready.
    if (record.sellerOrder.acceptedAt === null) {
      outcome = 'ordering.seller-order-not-accepted';
      return err({ code: 'ordering.seller-order-not-accepted' } as const);
    }
    const marked = markReady(record.sellerOrder, now);
    if (marked === null) {
      outcome = 'ordering.fulfilment-conflict';
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    if (issued !== null && deadlines === null) {
      outcome = 'access.unavailable';
      return err({ code: 'access.unavailable' } as const);
    }
    const ready = { ...marked, collectDeadlineAt: deadlines?.collectDeadline(now) ?? null };
    if ((await deps.orders.saveReady(context.market, ready)) !== 'saved') {
      // A second tab won the race: if it said ready, this is a repeat, else the order moved on.
      const fresh = await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value);
      if (fresh !== null && fresh.sellerOrder.readyAt !== null) return already(fresh);
      if (fresh !== null && fresh.sellerOrder.cancelledAt !== null) {
        outcome = 'ordering.seller-order-refunded';
        return err({ code: 'ordering.seller-order-refunded' } as const);
      }
      outcome = 'ordering.fulfilment-conflict';
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    // The ready time holds the seller order's row lock: a refund that committed before it is
    // seen here, and an admin cancellation that comes after it sees this ready mark (refund-flow
    // adminCancelOrder). A seller order whose every unit is refunded (or on its way back) was
    // cancelled: nothing is left to prepare, and the refusal rolls the ready time back.
    const target = await deps.refunds.findTarget(context.market, ready.id, record.orderId);
    if (target !== null && refundedInFull(target, 'not-failed')) {
      outcome = 'ordering.seller-order-refunded';
      return err({ code: 'ordering.seller-order-refunded' } as const);
    }
    let pickup: PickupStatus | null = null;
    if (ready.deliveryMethod === 'pickup') {
      if (issued === null) {
        // Defensive: no code was made because the order looked ready or past ready when it was
        // read first. Nothing is saved (the refusal rolls the ready time back).
        outcome = 'ordering.fulfilment-conflict';
        return err({ code: 'ordering.fulfilment-conflict' } as const);
      }
      const record0 = {
        sellerOrderId: ready.id,
        hash: issued.hash,
        sealed: issued.sealed,
        failedAttempts: 0,
        lockedAt: null,
        issuedAt: now,
      };
      await deps.pickupCodes.insert(context.market, record0);
      pickup = pickupStatusOf(record0);
    }
    // Written with the ready time, once per seller order (a repeat finds it ready). A refused
    // event rolls the change back: the seller sees a conflict and tries again.
    try {
      await deps.outbox.append(context, [
        SellerOrderReady.record({
          aggregateId: ready.id,
          aggregateVersion: SELLER_ORDER_EVENT_VERSION.ready,
          occurredAt: now,
          payload: {
            orderId: record.orderId,
            sellerOrderId: ready.id,
            sellerId: ready.sellerId,
          },
        }),
      ]);
    } catch (error) {
      if (error instanceof OutboxWriteRefusedError) {
        outcome = 'ordering.fulfilment-conflict';
        return err({ code: 'ordering.fulfilment-conflict' } as const);
      }
      throw error;
    }
    return ok({
      view: sellerOrderDetailView({ ...record, sellerOrder: ready }),
      record,
      pickup,
    });
  });
  logger.log({
    msg: 'ordering.seller-order-ready',
    outcome,
    sellerOrderId: sellerOrderId.value,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return labelled(deps, context, done);
}

/**
 * The seller accepts its paid seller order (seller accept flow, owner decisions of 30 Nov 2026):
 * from then on it prepares the order (packing slip, Mark unavailable, Ready). Ownership: only the
 * session's own paid seller orders are found (another shop's id answers exactly as an unknown
 * one). Idempotent: a repeat answers the current state and writes no second event. A cancelled
 * order (by an admin or the buyer) is refused with `ordering.seller-order-refunded`; one already
 * past acceptance answers its state. The guarded write holds the seller order's row lock, so a
 * cancellation racing it either commits first (this refuses) or sees the acceptance. The ready
 * deadline is stored with it while the Market's store hours switch is on (ADR-0064); settings or
 * hours that cannot be read refuse the acceptance with `access.unavailable`.
 */
export async function acceptSellerOrderAsSeller(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  const now = deps.clock.now();
  let outcome = 'accepted';
  const deadlines = await readStepDeadlines(deps, context, sellerId);
  const done = await deps.unitOfWork.run<Detailed, FulfilmentFailure>(context.market, async () => {
    const answer = async (current: SellerOrderRecord, why: string) => {
      outcome = why;
      return ok({
        view: sellerOrderDetailView(current),
        record: current,
        pickup: await pickupStatusFor(deps, context.market, current.sellerOrder),
      });
    };
    const refused = (
      code:
        'ordering.seller-order-refunded' | 'ordering.fulfilment-conflict' | 'access.unavailable',
    ) => {
      outcome = code;
      return err({ code } as const);
    };
    const record = await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value);
    if (record === null) {
      outcome = 'ordering.seller-order-not-found';
      return err({ code: 'ordering.seller-order-not-found' } as const);
    }
    if (record.sellerOrder.acceptedAt !== null) return answer(record, 'already-accepted');
    if (record.sellerOrder.cancelledAt !== null) return refused('ordering.seller-order-refunded');
    const taken = acceptSellerOrder(record.sellerOrder, now);
    if (taken === null) return refused('ordering.fulfilment-conflict');
    if (deadlines === null) return refused('access.unavailable');
    const accepted = { ...taken, readyDeadlineAt: deadlines.readyDeadline(taken, now) };
    if ((await deps.orders.saveAccepted(context.market, accepted)) !== 'saved') {
      // Another tab won (a repeat), or the order was cancelled meanwhile.
      const fresh = await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value);
      if (fresh !== null && fresh.sellerOrder.acceptedAt !== null) {
        return answer(fresh, 'already-accepted');
      }
      if (fresh !== null && fresh.sellerOrder.cancelledAt !== null) {
        return refused('ordering.seller-order-refunded');
      }
      return refused('ordering.fulfilment-conflict');
    }
    // Under the row lock: a refund that committed before it (every unit given back) means the
    // order was cancelled; the refusal rolls the acceptance back.
    const target = await deps.refunds.findTarget(context.market, accepted.id, record.orderId);
    if (target !== null && refundedInFull(target, 'not-failed')) {
      return refused('ordering.seller-order-refunded');
    }
    // Written with the acceptance, once per seller order. A refused event rolls it back.
    try {
      await deps.outbox.append(context, [
        SellerOrderAccepted.record({
          aggregateId: accepted.id,
          aggregateVersion: SELLER_ORDER_EVENT_VERSION.accepted,
          occurredAt: now,
          payload: {
            orderId: record.orderId,
            sellerOrderId: accepted.id,
            sellerId: accepted.sellerId,
          },
        }),
      ]);
    } catch (error) {
      if (error instanceof OutboxWriteRefusedError) return refused('ordering.fulfilment-conflict');
      throw error;
    }
    return ok({
      view: sellerOrderDetailView({ ...record, sellerOrder: accepted }),
      record,
      pickup: null,
    });
  });
  logger.log({
    msg: 'ordering.seller-order-accept',
    outcome,
    sellerOrderId: sellerOrderId.value,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return labelled(deps, context, done);
}

/** Records the delivery of a shipped seller order. */
export async function deliverSellerOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run<Detailed, FulfilmentFailure>(context.market, async () => {
    const record = await deps.orders.findForSeller(context.market, sellerId, sellerOrderId.value);
    if (record === null) return err({ code: 'ordering.seller-order-not-found' } as const);
    const delivered = markDelivered(record.sellerOrder, now);
    if (delivered === null) return err({ code: 'ordering.fulfilment-conflict' } as const);
    const saved = await deps.orders.saveFulfilment(
      context.market,
      delivered,
      record.sellerOrder.fulfilment,
    );
    if (saved !== 'saved') return err({ code: 'ordering.fulfilment-conflict' } as const);
    await deps.outbox.append(context, [
      deliveredEvent(record.orderId, delivered, now, 'seller-click'),
    ]);
    return ok({ view: sellerOrderDetailView({ ...record, sellerOrder: delivered }), record });
  });
  return labelled(deps, context, done);
}

/**
 * The seller types the buyer's 4-digit pickup code at the handover. A correct code records the
 * pickup order as collected: `delivered` in one step, with no carrier (the seller never
 * delivers; the buyer came to the shop). In order: only the session's own pickup order is found
 * (another shop's id answers as an unknown one); an already collected order answers its state
 * without reading the code (idempotent); the order must be ready; the typed code is hashed under
 * the buyer's key outside the unit and compared with the stored hash in constant time. A wrong
 * code is counted in the same unit that read it, and the fifth locks the order: from then on
 * every code is refused until the buyer asks for a new one. The code is never logged.
 */
export async function confirmSellerPickup(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown; readonly code: unknown },
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  const code = parsePickupCode(input?.code);
  if (code === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
  }
  const { market } = context;
  const now = deps.clock.now();
  const log = (outcome: string, extra: Record<string, unknown> = {}) =>
    logger.log({
      msg: 'ordering.seller-pickup-confirm',
      outcome,
      ...extra,
      sellerOrderId: sellerOrderId.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  const first = await deps.unitOfWork.run<SellerOrderRecord, FulfilmentFailure>(
    market,
    async () => {
      const record = await deps.orders.findForSeller(market, sellerId, sellerOrderId.value);
      return record === null
        ? err({ code: 'ordering.seller-order-not-found' } as const)
        : ok(record);
    },
    { readOnly: true },
  );
  if (!first.ok) {
    log(first.error.code);
    return first;
  }
  const seen = first.value;
  const detailed = (record: SellerOrderRecord): Result<Detailed, FulfilmentFailure> =>
    ok({ view: sellerOrderDetailView(record), record, pickup: null });
  if (seen.sellerOrder.deliveryMethod !== 'pickup') {
    log('ordering.fulfilment-conflict', { reason: 'not-pickup' });
    return err({ code: 'ordering.fulfilment-conflict' });
  }
  if (seen.sellerOrder.fulfilment === 'delivered') {
    log('already-collected');
    return labelled(deps, context, detailed(seen));
  }
  if (seen.sellerOrder.cancelledAt !== null) {
    // The platform cancelled it (the buyer did not come in time, part B2): the code is dead, and a
    // wrong try is not even counted.
    log('ordering.fulfilment-conflict', { reason: 'cancelled' });
    return err({ code: 'ordering.fulfilment-conflict' });
  }
  if (seen.sellerOrder.fulfilment !== 'to-ship' || seen.sellerOrder.readyAt === null) {
    log('ordering.fulfilment-conflict', { reason: 'not-ready' });
    return err({ code: 'ordering.fulfilment-conflict' });
  }
  const typed = await deps.pickupVault.digest(market, seen.accountId, seen.sellerOrder.id, code);
  if (!typed.ok) {
    log('ordering.fulfilment-conflict', { reason: 'key-destroyed' });
    return err({ code: 'ordering.fulfilment-conflict' });
  }
  type Verdict =
    | { readonly kind: 'collected' | 'already'; readonly record: SellerOrderRecord }
    | { readonly kind: 'locked' }
    | { readonly kind: 'wrong'; readonly status: PickupStatus };
  const done = await deps.unitOfWork.run<Verdict, FulfilmentFailure>(market, async () => {
    const record = await deps.orders.findForSeller(market, sellerId, sellerOrderId.value);
    if (record === null) return err({ code: 'ordering.seller-order-not-found' } as const);
    if (record.sellerOrder.fulfilment === 'delivered') {
      return ok({ kind: 'already', record } as const);
    }
    const stored = await deps.pickupCodes.find(market, record.sellerOrder.id);
    // `awaitsHandover`: ready, to ship and not cancelled (a cancel that committed meanwhile wins).
    if (stored === null || !awaitsHandover(record.sellerOrder)) {
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    if (pickupStatusOf(stored).locked) return ok({ kind: 'locked' } as const);
    if (!hashesMatch(stored.hash, typed.value)) {
      // Counted in this unit, which commits: the count must outlive the refusal. The answer is
      // `ok` for that reason only; the caller turns it into the refusal.
      const status = await deps.pickupCodes.registerFailure(market, record.sellerOrder.id, now);
      return ok({ kind: 'wrong', status: status ?? pickupStatusOf(stored) } as const);
    }
    const collected = markCollected(record.sellerOrder, now);
    if (collected === null) return err({ code: 'ordering.fulfilment-conflict' } as const);
    const saved = await deps.orders.saveFulfilment(market, collected, 'to-ship');
    if (saved !== 'saved') return err({ code: 'ordering.fulfilment-conflict' } as const);
    await deps.outbox.append(context, [
      deliveredEvent(record.orderId, collected, now, 'seller-click'),
    ]);
    return ok({ kind: 'collected', record: { ...record, sellerOrder: collected } } as const);
  });
  if (!done.ok) {
    log(done.error.code);
    return done;
  }
  switch (done.value.kind) {
    case 'collected':
    case 'already':
      log(done.value.kind === 'collected' ? 'collected' : 'already-collected');
      return labelled(deps, context, detailed(done.value.record));
    case 'locked':
      log('locked');
      return err({ code: 'ordering.pickup-code-locked' });
    case 'wrong':
      log(done.value.status.locked ? 'wrong-code-locked' : 'wrong-code', {
        attemptsLeft: done.value.status.attemptsLeft,
      });
      return done.value.status.locked
        ? err({ code: 'ordering.pickup-code-locked' })
        : err({
            code: 'ordering.pickup-code-invalid',
            attemptsLeft: done.value.status.attemptsLeft,
          });
  }
}

/**
 * The step's answer with the names of its lines, the customer as the shop knows them (code and
 * first name only) and the customer's note to the shop, read after the unit has closed. Every
 * seller answer goes through here. The shop never gets the delivery address, the recipient's full
 * name or phone (owner decision 2026-11-17): the platform books the delivery. The sealed details
 * are opened only for the note, and only while {@link sellerMaySeeShipTo} allows it.
 */
export async function labelled(
  deps: OrderingDependencies,
  context: CallContext,
  result: Result<Detailed, FulfilmentFailure>,
): Promise<Result<LabelledSellerOrderShipView, FulfilmentFailure>> {
  if (!result.ok) return result;
  const { view, record } = result.value;
  const [[one], customerAnswer] = await Promise.all([
    labelSellerOrders(deps.labels, context, [view]),
    deps.labels.sellerCustomersOf(context, [record.accountId]).then(
      (found) => ({ status: 'fulfilled', value: found }) as const,
      (reason: unknown) => ({ status: 'rejected', reason }) as const,
    ),
  ]);
  const customers = settled(context, 'seller-customers', customerAnswer);
  const refunds = await deps.unitOfWork.run<readonly Refund[], never>(
    context.market,
    async () =>
      ok(await deps.refunds.listOfSellerOrder(context.market, view.sellerOrderId, view.sellerId)),
    { readOnly: true },
  );
  // The seller loses the note once nothing is left to send, 30 days after delivery or 60 days
  // after an undelivered shipment (owner decisions 2026-11-14 and 2026-11-15); it is then not
  // even opened. A cancelled order is never found for its seller (only paid ones are), and an
  // admin cancelling a paid order refunds every unit, so the refunds decide here. Refunds that
  // could not be read count as refunded in full: fail closed.
  const shown = sellerMaySeeShipTo(
    {
      fulfilment: view.fulfilment,
      shippedAt: view.shippedAt,
      deliveredAt: view.deliveredAt,
      cancelledOrRefundedInFull: !refunds.ok || linesRefundedInFull(view.lines, refunds.value),
    },
    deps.clock.now(),
  );
  const shipTo = shown
    ? await openShipTo(deps, context, record.accountId, record.shipToSealed)
    : null;
  const customer = customers?.get(record.accountId) ?? null;
  const collectBy = await collectByFor(deps, context, record);
  return ok({
    ...one!,
    // Built field by field, so nothing else of the sealed details reaches the seller.
    customer: customer === null ? null : { code: customer.code, firstName: customer.firstName },
    buyerNote: shipTo?.sellerNotes?.[view.sellerId] ?? null,
    refunds: refunds.ok ? refunds.value.map((r) => sellerOrderRefundView(r)) : [],
    pickup: result.value.pickup ?? null,
    collectBy,
  });
}

export interface ShipmentRecording {
  readonly recorded: number;
  /** Cancelled seller orders whose committed lines inventory released (BUG-017). */
  readonly released: number;
  /** Seller orders whose lines inventory refused or could not be reached for; tried again next run. */
  readonly failed: readonly { readonly sellerOrderId: string; readonly code: string }[];
}

/** The most seller orders one run takes, so a long outage does not become one long unit. */
const RECORD_BATCH = 20;

/**
 * The worker's side: tells inventory that the lines of each shipped seller order have left
 * (`recordShipment` is keyed by the order line, so a repeat is harmless), then marks the seller
 * order recorded. A refusal leaves the seller order unmarked for the next run.
 */
export async function recordShipments(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<ShipmentRecording, FulfilmentFailure>> {
  const pending = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findUnrecordedShipments>>,
    FulfilmentFailure
  >(
    context.market,
    async () => ok(await deps.orders.findUnrecordedShipments(context.market, RECORD_BATCH)),
    { readOnly: true },
  );
  if (!pending.ok) return pending;
  let recorded = 0;
  const failed: { sellerOrderId: string; code: string }[] = [];
  for (const record of pending.value) {
    let problem: string | null = null;
    for (const line of record.lines) {
      const done = await deps.inventory.recordShipment(context, { orderLineId: line.id });
      if (!done.ok) {
        problem = done.error.code;
        break;
      }
    }
    if (problem !== null) {
      failed.push({ sellerOrderId: record.sellerOrder.id, code: problem });
      continue;
    }
    const at = deps.clock.now();
    await deps.unitOfWork.run<true, FulfilmentFailure>(context.market, async () => {
      await deps.orders.markInventoryRecorded(context.market, record.sellerOrder.id, at);
      return ok(true as const);
    });
    recorded += 1;
  }
  const released = await releaseCancelledStock(deps, context, failed);
  if (!released.ok) return released;
  return ok({ recorded, released: released.value, failed });
}

/**
 * The worker's side of an admin's cancellation (BUG-017): cancels the committed lines of each
 * cancelled seller order in inventory, so the units are sellable again (`cancelCommittedLine` is
 * keyed by the order line, so a repeat is harmless), then marks the seller order released. A line
 * inventory no longer holds as committed (never committed, or already cancelled) counts as done.
 * Any other refusal leaves the seller order for the next run and is reported in `failed`.
 */
async function releaseCancelledStock(
  deps: OrderingDependencies,
  context: CallContext,
  failed: { sellerOrderId: string; code: string }[],
): Promise<Result<number, FulfilmentFailure>> {
  const pending = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findStockToRelease>>,
    FulfilmentFailure
  >(
    context.market,
    async () => ok(await deps.orders.findStockToRelease(context.market, RECORD_BATCH)),
    { readOnly: true },
  );
  if (!pending.ok) return pending;
  let released = 0;
  for (const record of pending.value) {
    let problem: string | null = null;
    for (const line of record.lines) {
      const done = await deps.inventory.cancelCommittedLine(context, { orderLineId: line.id });
      if (!done.ok && done.error.code !== 'inventory.line.not-found') {
        problem = done.error.code;
        break;
      }
    }
    if (problem !== null) {
      failed.push({ sellerOrderId: record.sellerOrder.id, code: problem });
      continue;
    }
    const at = deps.clock.now();
    await deps.unitOfWork.run<true, FulfilmentFailure>(context.market, async () => {
      await deps.orders.markStockReleased(context.market, record.sellerOrder.id, at);
      return ok(true as const);
    });
    released += 1;
  }
  return ok(released);
}
