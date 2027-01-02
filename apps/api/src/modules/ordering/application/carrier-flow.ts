import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { HANDLER_BUDGET_MS, type EventDelivery } from '../../../platform/events/event-delivery';
import { bookingMomentOf, type DeliveryAttention } from '../domain/delivery-method';
import { OrderShipped, SELLER_ORDER_EVENT_VERSION } from '../domain/events';
import {
  markDelivered,
  markNeedsAttention,
  markCarrierProblem,
  markShipped,
  parseShipment,
  type OrderState,
  type SellerOrder,
} from '../domain/order';
import { formatSellerOrderReference } from '../domain/order-reference';
import { refundedInFull } from '../domain/refund';
import type { CarrierDeliveryRequest } from '../../shipping';
import type { OrderingDependencies } from './checkout-flow';
import { deliveredEvent } from './delivery-event';
import { openShipTo } from './read-flow';

// Ordering's side of the real-time carrier (SHP-02/03): once an order is paid and accepted (or
// made ready, by method), each seller order is offered to shipping's `real_time_delivery`
// strategy; when the carrier reports progress, the shipment and the delivery are recorded as a
// seller would record them (SHP-01), so the "Shipped" email, inventory's shipment record and the
// ledger work unchanged. The customer's address is opened here and passed to shipping in process
// only: it is never logged or stored outside the sealed order.

const logger = new Logger('OrderingCarrierFlow');

/**
 * What one booking may take (the carrier call, at most 6 s by the Market config, and shipping's
 * units) and what the inbox unit needs at the end. A next seller order is started only while both
 * still fit in the handler budget; otherwise the delivery is retried and the seller orders
 * already booked answer `already-booked` at once.
 */
const ONE_BOOKING_MS = 8_000;
const INBOX_UNIT_MS = 7_000;

export type CarrierStepFailure =
  | { readonly code: 'validation.failed' }
  /** A temporary fault (shipping or the carrier is out of reach): the delivery is retried. */
  | { readonly code: 'ordering.try-again' };

export interface CarrierStepOutput {
  readonly code:
    | 'ordering.carrier.handled'
    | 'ordering.carrier.already-handled'
    | 'ordering.carrier.not-applicable';
}

const output = (handled: boolean, applied: boolean): CarrierStepOutput => ({
  code: !handled
    ? 'ordering.carrier.already-handled'
    : applied
      ? 'ordering.carrier.handled'
      : 'ordering.carrier.not-applicable',
});

/**
 * What shipping is asked to book for one seller order: the buyer's method and window, the drop-off
 * from the sealed address (in process only, never stored or logged), the fleet and price the buyer
 * was charged, what the buyer paid, whether the parcel is ready and its size. Shared by the booking
 * and the admin's rebook (which has no `language`: only the platform itself reads it).
 */
export function carrierRequestOf(
  order: OrderState,
  sellerOrder: SellerOrder,
  method: Exclude<SellerOrder['deliveryMethod'], 'pickup'>,
  shipTo: NonNullable<Awaited<ReturnType<typeof openShipTo>>>,
  language: string | null = null,
): CarrierDeliveryRequest {
  return {
    orderId: order.id,
    sellerOrderId: sellerOrder.id,
    sellerId: sellerOrder.sellerId,
    service: {
      method,
      window:
        sellerOrder.deliveryWindow === null
          ? null
          : {
              start: sellerOrder.deliveryWindow.start.toString(),
              end: sellerOrder.deliveryWindow.end.toString(),
            },
    },
    dropoff: {
      contactName: `${shipTo.recipientFirstName} ${shipTo.recipientLastName}`.trim(),
      contactPhone: shipTo.phone,
      addressLines: [shipTo.line1, shipTo.line2 ?? '', shipTo.suburb, shipTo.region ?? ''],
      postcode: shipTo.postcode,
      // From the saved address the buyer picked at checkout, never free text.
      locality: shipTo.suburb,
      region: shipTo.region,
      notes: shipTo.deliveryNotes,
      language,
    },
    ready: sellerOrder.readyAt !== null,
    displayReference: formatSellerOrderReference(order.reference, sellerOrder.position),
    buyerPaidMinor: Number(
      sellerOrder.shipping -
        sellerOrder.shippingDiscount +
        // A Market that adds tax on top: the buyer paid it too.
        (sellerOrder.shippingTaxInclusive === false ? (sellerOrder.shippingTax ?? 0n) : 0n),
    ),
    // The fleet and price the buyer was charged for: a booking with another fleet is absorbed
    // by the platform up to the Market's cap (the buyer is never charged more).
    ...(sellerOrder.deliveryQuote === null
      ? {}
      : {
          charged: {
            fleet: sellerOrder.deliveryQuote.fleet,
            quoteMinor: Number(sellerOrder.deliveryQuote.quoteAmount),
          },
        }),
    parcel: {
      // The parcel that was priced; an older order takes the Market's defaults.
      ...(sellerOrder.deliveryQuote?.parcel ?? {}),
      itemCount: order.lines
        .filter((line) => line.sellerOrderId === sellerOrder.id)
        .reduce((count, line) => count + line.quantity, 0),
      declaredValueMinor: Number(sellerOrder.subtotal),
    },
  };
}

/**
 * Books each of the seller orders with shipping's `real_time_delivery` strategy, in order, while
 * the handler budget lasts. Shipping decides whether a carrier takes one (and books once per seller
 * order), so a repeated call is harmless. A temporary fault stops the run and the delivery is
 * retried; the ones already booked answer `already-booked` the next time. An order no carrier can
 * take (`no-carrier`, `refused`) gets the platform-attention state: the seller never delivers
 * instead. Returns how many seller orders were newly booked.
 */
async function bookSellerOrders(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  sellerOrders: readonly SellerOrder[],
): Promise<Result<number, CarrierStepFailure>> {
  const { market } = context;
  let booked = 0;
  const shipTo = await openShipTo(deps, context, order.accountId, order.shipToSealed);
  // An erased account has no address left: nothing can be handed to a carrier.
  if (shipTo === null) return ok(booked);
  const language = await buyerLanguageOf(deps, context, order.accountId);
  const started = deps.clock.now().epochMilliseconds;
  for (const [index, sellerOrder] of sellerOrders.entries()) {
    const elapsed = deps.clock.now().epochMilliseconds - started;
    if (index > 0 && elapsed + ONE_BOOKING_MS + INBOX_UNIT_MS > HANDLER_BUDGET_MS) {
      logger.warn({
        msg: 'ordering.carrier-booking-deferred',
        orderId: order.id,
        remaining: sellerOrders.length - index,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'ordering.try-again' });
    }
    // A seller order refunded in full (or on its way to it) is never handed to a carrier,
    // whichever of the refund and this delivery came first (Hassan H1).
    const target = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.refunds.findTarget(market, sellerOrder.id, order.id)),
      { readOnly: true },
    );
    if (!target.ok) return err({ code: 'ordering.try-again' });
    if (
      sellerOrder.cancelledAt !== null ||
      (target.value !== null && refundedInFull(target.value, 'not-failed'))
    ) {
      logger.log({
        msg: 'ordering.carrier-booking-skipped-refunded',
        orderId: order.id,
        sellerOrderId: sellerOrder.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      continue;
    }
    const method = sellerOrder.deliveryMethod;
    // A pickup is never carried; the callers filter, this keeps the type honest.
    if (method === 'pickup') continue;
    const answer = await deps.shipping.bookCarrierDelivery(
      context,
      carrierRequestOf(order, sellerOrder, method, shipTo, language),
    );
    if (!answer.ok) {
      logger.warn({
        msg: 'ordering.carrier-booking-failed',
        code: answer.error.code,
        orderId: order.id,
        sellerOrderId: sellerOrder.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      // A refused request will not pass later either: only a temporary fault is retried.
      if (answer.error.code === 'shipping.carrier-unavailable') {
        return err({ code: 'ordering.try-again' });
      }
      await recordAttention(deps, context, order.id, sellerOrder.id, 'no-carrier');
      continue;
    }
    if (answer.value === 'booked') {
      booked += 1;
      await recordCourierBooked(deps, context, sellerOrder.id);
    }
    if (answer.value === 'no-carrier' || answer.value === 'refused') {
      await recordAttention(deps, context, order.id, sellerOrder.id, 'no-carrier');
    }
    // A fleet that cannot dedupe went quiet: the order may be booked there, and it is never
    // booked again or given to another fleet, so an admin checks with the fleet.
    if (answer.value === 'unknown') {
      await recordAttention(deps, context, order.id, sellerOrder.id, 'carrier-unknown');
    }
  }
  return ok(booked);
}

/** The language the buyer keeps on the account, or null; never a reason not to book. */
async function buyerLanguageOf(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: OrderState['accountId'],
): Promise<string | null> {
  try {
    const answer = await deps.identity.customerLanguageOf(context, accountId);
    return answer.ok ? answer.value : null;
  } catch {
    return null;
  }
}

/**
 * Tells the courier that the parcel is ready, when the seller has said so. Called when shipping
 * reports a booking (an admin's rebook too) and when the seller marks a scheduled order ready, and
 * read afresh each time: whichever of the two comes last sees the other. Never for a seller order
 * that is cancelled, refunded in full or on its way to it: no courier is hurried to it.
 * Returns false when it must be tried again (a repeat is harmless).
 */
async function signalReady(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<boolean> {
  const { market } = context;
  const fresh = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        order: await deps.orders.findById(market, orderId),
        target: await deps.refunds.findTarget(market, sellerOrderId, orderId),
      }),
    { readOnly: true },
  );
  if (!fresh.ok) return false;
  const { order, target } = fresh.value;
  const current = order?.sellerOrders.find((s) => s.id === sellerOrderId);
  if (
    current === undefined ||
    current.readyAt === null ||
    current.cancelledAt !== null ||
    current.fulfilment !== 'to-ship' ||
    (target !== null && refundedInFull(target, 'not-failed'))
  ) {
    return true;
  }
  const answer = await deps.shipping.signalCarrierReady(context, sellerOrderId);
  return answer.ok || answer.error.code !== 'shipping.carrier-unavailable';
}

/**
 * No carrier can take the seller order: it gets the "needs platform attention" state and a warn
 * line with ids only, for an admin to follow up. The seller is not asked to deliver. Written once
 * (a repeat finds it recorded); a failed write is logged and the delivery moves on, because a
 * retry would only ask the carrier the same question.
 */
/** Notes, once, that shipping booked a courier (Shipments: Courier booked). A write that fails is only logged: the booking exists either way. */
async function recordCourierBooked(
  deps: OrderingDependencies,
  context: CallContext,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<void> {
  const { market } = context;
  const now = deps.clock.now();
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.orders.saveCourierBooked(market, sellerOrderId, now);
      return ok(true as const);
    });
  } catch {
    logger.warn({
      msg: 'ordering.courier-booked-not-recorded',
      sellerOrderId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  }
}

async function recordAttention(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
  reason: DeliveryAttention,
): Promise<void> {
  const { market } = context;
  logger.warn({
    msg: 'ordering.delivery-needs-platform-attention',
    reason,
    orderId,
    sellerOrderId,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  await deps.unitOfWork.run<true, never>(market, async () => {
    const fresh = await deps.orders.findById(market, orderId);
    const current = fresh?.sellerOrders.find((s) => s.id === sellerOrderId);
    const flagged = current === undefined ? null : markNeedsAttention(current, reason);
    if (flagged !== null) await deps.orders.saveAttention(market, flagged);
    return ok(true as const);
  });
}

/**
 * `book-ready-carrier-delivery`, for `ordering.seller-order-ready.v1`: the seller said the order
 * is ready, so an `instant` or `same_day` seller order is booked with the carrier now. `scheduled`
 * was booked once accepted, so its carrier is told that the parcel is ready; a pickup never books a
 * carrier. Both are `not-applicable`: nothing was booked. The
 * inbox mark is written last; a temporary fault retries the delivery.
 */
export async function bookReadyCarrierDelivery(
  deps: OrderingDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
  },
): Promise<Result<CarrierStepOutput, CarrierStepFailure>> {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.orders.findById(market, orderId.value)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'ordering.try-again' });
  const order = read.value;
  const sellerOrder = order?.sellerOrders.find((s) => s.id === sellerOrderId.value);
  let booked = 0;
  if (
    order !== null &&
    sellerOrder !== undefined &&
    order.status === 'confirmed' &&
    sellerOrder.fulfilment === 'to-ship' &&
    sellerOrder.readyAt !== null &&
    bookingMomentOf(sellerOrder.deliveryMethod) === 'ready'
  ) {
    const done = await bookSellerOrders(deps, context, order, [sellerOrder]);
    if (!done.ok) return done;
    booked = done.value;
  } else if (
    order?.status === 'confirmed' &&
    sellerOrder?.deliveryMethod === 'scheduled' &&
    !(await signalReady(deps, context, order.id, sellerOrder.id))
  ) {
    return err({ code: 'ordering.try-again' });
  }
  const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
    Promise.resolve(ok(undefined)),
  );
  if (!marked.ok) return err({ code: 'ordering.try-again' });
  return ok(output(marked.value.handled, booked > 0));
}

/**
 * `book-accepted-carrier-delivery`, for `ordering.seller-order-accepted.v1` (seller accept flow,
 * owner decision of 30 Nov 2026): the seller accepted its part of the order, so a `scheduled`
 * seller order is booked with the carrier now, for the buyer's window. Only that seller order:
 * the other parts of the order wait for their own sellers. One cancelled meanwhile (the buyer
 * cancelled it, an admin refunded it) or no longer to ship is `not-applicable`; any other method
 * is booked when ready or never. Shipping books once per seller order, so a repeated delivery, or
 * one racing another delivery of it, answers `already-booked`. Accepted after the buyer's window
 * opened (the deadline job of phase 2 cancels such an order first, whichever commits first), it is
 * still booked, since the buyer paid and the seller said yes, and a warn line with ids only lets an
 * admin follow the late window up. The inbox mark is written last; a temporary fault retries the
 * delivery.
 */
export async function bookAcceptedCarrierDelivery(
  deps: OrderingDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
  },
): Promise<Result<CarrierStepOutput, CarrierStepFailure>> {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.orders.findById(market, orderId.value)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'ordering.try-again' });
  const order = read.value;
  const sellerOrder = order?.sellerOrders.find((s) => s.id === sellerOrderId.value);
  let booked = 0;
  if (
    order !== null &&
    sellerOrder !== undefined &&
    order.status === 'confirmed' &&
    sellerOrder.fulfilment === 'to-ship' &&
    sellerOrder.acceptedAt !== null &&
    bookingMomentOf(sellerOrder.deliveryMethod) === 'acceptance'
  ) {
    const window = sellerOrder.deliveryWindow;
    if (window !== null && Temporal.Instant.compare(sellerOrder.acceptedAt, window.start) >= 0) {
      logger.warn({
        msg: 'ordering.carrier-booking-after-window-opened',
        orderId: order.id,
        sellerOrderId: sellerOrder.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    const done = await bookSellerOrders(deps, context, order, [sellerOrder]);
    if (!done.ok) return done;
    booked = done.value;
  }
  const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
    Promise.resolve(ok(undefined)),
  );
  if (!marked.ok) return err({ code: 'ordering.try-again' });
  return ok(output(marked.value.handled, booked > 0));
}

/**
 * `record-carrier-progress`, for `shipping.carrier-delivery-progressed.v1`: the current state of
 * the seller order's carrier delivery is read from shipping (so a late or repeated event acts on
 * today's state), then, in the inbox unit, picked up is recorded as shipped (carrier name and the
 * carrier's id as the tracking reference, with `ordering.order-shipped.v1`) and delivered as
 * delivered (shipped first when the pickup was never reported). An exception or a cancellation
 * changes no fulfilment: the seller order is flagged `carrier-exception` or `carrier-cancelled`
 * for an admin (a later delivery clears it). A new booking changes nothing either; its courier is
 * told when the parcel is ready already.
 */
export async function recordCarrierProgress(
  deps: OrderingDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
  },
): Promise<Result<CarrierStepOutput, CarrierStepFailure>> {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const shipment = await deps.shipping.carrierShipment(context, sellerOrderId.value);
  if (!shipment.ok) {
    if (shipment.error.code === 'shipping.carrier-delivery-not-found') {
      return err({ code: 'validation.failed' });
    }
    return err({ code: 'ordering.try-again' });
  }
  const { progress } = shipment.value;
  // A new booking of a parcel that is ready already: its courier is told.
  if (
    progress === 'booked' &&
    !(await signalReady(deps, context, orderId.value, sellerOrderId.value))
  ) {
    return err({ code: 'ordering.try-again' });
  }
  const parsed = parseShipment({
    carrier: shipment.value.carrierName,
    trackingRef: shipment.value.trackingRef,
  });
  if (!parsed.ok) return err({ code: 'validation.failed' });
  const now = deps.clock.now();
  let movedAfterCancel = false;
  const marked = await deps.unitOfWork.runOnce<boolean, CarrierStepFailure>(
    market,
    input.delivery,
    async () => {
      if (progress === 'exception' || progress === 'cancelled') {
        // A failed or returned delivery, or a booking the fleet cancelled: the seller order stays
        // as it is and is flagged for an admin (Shipments, Courier problems). A cancelled or fully
        // refunded seller order is not flagged: its own cancellation is what cancelled the booking.
        const problemOrder = await deps.orders.findById(market, orderId.value);
        const problem = problemOrder?.sellerOrders.find((s) => s.id === sellerOrderId.value);
        if (problemOrder === null || problemOrder.status !== 'confirmed' || problem === undefined) {
          return ok(false);
        }
        const flagged = markCarrierProblem(
          problem,
          progress === 'exception' ? 'carrier-exception' : 'carrier-cancelled',
        );
        if (flagged === null) return ok(false);
        return ok((await deps.orders.saveCarrierProblem(market, flagged)) === 'saved');
      }
      if (progress !== 'picked-up' && progress !== 'delivered') return ok(false);
      const order = await deps.orders.findById(market, orderId.value);
      const current = order?.sellerOrders.find((s) => s.id === sellerOrderId.value);
      if (order === null || order.status !== 'confirmed' || current === undefined) {
        // The carrier moved a parcel of an order that is no longer confirmed (refunded meanwhile):
        // an admin must follow it up, so it is logged at warn with ids only.
        logger.warn({
          msg: 'ordering.carrier-progress-on-unconfirmed-order',
          progress,
          orderId: orderId.value,
          sellerOrderId: sellerOrderId.value,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return ok(false);
      }
      if (current.cancelledAt !== null && current.fulfilment === 'to-ship') {
        // The carrier picked up a parcel of a seller order that was cancelled (its seller rejected
        // it, the buyer or an admin cancelled it) before its booking was cancelled: never shipped
        // (the money is back), and an admin follows the parcel up with the fleet.
        logger.warn({
          msg: 'ordering.carrier-progress-on-cancelled-seller-order',
          progress,
          orderId: orderId.value,
          sellerOrderId: sellerOrderId.value,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        movedAfterCancel = true;
        return ok(false);
      }
      let sellerOrder = current;
      let changed = false;
      if (sellerOrder.fulfilment === 'to-ship') {
        const shipped = markShipped(sellerOrder, parsed.shipment, now);
        if (shipped === null) return ok(false);
        if ((await deps.orders.saveFulfilment(market, shipped, 'to-ship')) !== 'saved') {
          return err({ code: 'ordering.try-again' });
        }
        await deps.outbox.append(
          context,
          [
            OrderShipped.record({
              aggregateId: shipped.id,
              aggregateVersion: SELLER_ORDER_EVENT_VERSION.shipped,
              occurredAt: now,
              payload: { orderId: order.id, sellerOrderId: shipped.id, sellerId: shipped.sellerId },
            }),
          ],
          input.delivery.eventId,
        );
        sellerOrder = shipped;
        changed = true;
      }
      if (progress === 'delivered' && sellerOrder.fulfilment === 'shipped') {
        const delivered = markDelivered(sellerOrder, now);
        if (delivered === null) return ok(changed);
        if ((await deps.orders.saveFulfilment(market, delivered, 'shipped')) !== 'saved') {
          return err({ code: 'ordering.try-again' });
        }
        await deps.outbox.append(
          context,
          [deliveredEvent(order.id, delivered, now, 'carrier')],
          input.delivery.eventId,
        );
        changed = true;
      }
      return ok(changed);
    },
  );
  if (!marked.ok) return marked;
  if (movedAfterCancel && marked.value.handled) {
    await recordAttention(deps, context, orderId.value, sellerOrderId.value, 'cancel-unknown');
  }
  return ok(output(marked.value.handled, marked.value.handled && marked.value.value));
}

/**
 * `cancel-carrier-after-refund`, for `ordering.refund-succeeded.v1` (Hassan M2): once every unit
 * of a seller order is refunded, its real-time carrier delivery is cancelled if the carrier has
 * not picked it up yet. A partial refund leaves the delivery as it is. When the carrier can no
 * longer cancel (picked up meanwhile), the parcel is on its way although the money is back: that
 * is logged at warn with ids only for an admin. The inbox mark is written last.
 */
export async function cancelCarrierAfterRefund(
  deps: OrderingDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
  },
): Promise<Result<CarrierStepOutput, CarrierStepFailure>> {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.refunds.findTarget(market, sellerOrderId.value, orderId.value)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'ordering.try-again' });
  const target = read.value;
  if (target === null) return err({ code: 'validation.failed' });
  let cancelled = false;
  // Only refunds Stripe confirmed count: a pending one may still fail, and the goods are owed.
  if (refundedInFull(target, 'succeeded')) {
    const answer = await deps.shipping.cancelCarrierDelivery(context, sellerOrderId.value);
    if (!answer.ok) {
      if (answer.error.code === 'validation.failed') return err({ code: 'validation.failed' });
      return err({ code: 'ordering.try-again' });
    }
    if (answer.value === 'not-cancellable') {
      logger.warn({
        msg: 'ordering.carrier-delivery-not-cancelled-after-refund',
        orderId: orderId.value,
        sellerOrderId: sellerOrderId.value,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    if (answer.value === 'none') {
      // No booking (yet): the booking step skips a seller order refunded in full.
      logger.log({
        msg: 'ordering.carrier-delivery-none-after-refund',
        orderId: orderId.value,
        sellerOrderId: sellerOrderId.value,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    if (answer.value === 'unknown') {
      // The fleet cannot dedupe, so its refusal does not say whether the parcel is still booked
      // although the money is back: an admin checks with the fleet.
      await recordAttention(deps, context, orderId.value, sellerOrderId.value, 'cancel-unknown');
    }
    cancelled = answer.value === 'cancelled';
  }
  const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
    Promise.resolve(ok(undefined)),
  );
  if (!marked.ok) return err({ code: 'ordering.try-again' });
  return ok(output(marked.value.handled, cancelled));
}

/**
 * `record-fallback-over-cap`, for `shipping.delivery-fallback-over-cap.v1`: shipping booked another
 * fleet than the one the buyer was charged for and the platform's extra cost passed the Market's
 * cap. Also for `shipping.delivery-charged-over-cap.v1`: the courier itself charged more than the quote
 * by more than that cap. The seller order gets a timestamp (once; a repeated delivery finds it set) that the admin
 * Shipments list shows as "Cost over cap" until the part is delivered, cancelled or refunded.
 * It never changes the seller order's fulfilment or attention. The inbox mark is written in the
 * same unit.
 */
export async function recordFallbackOverCap(
  deps: OrderingDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
  },
): Promise<Result<CarrierStepOutput, CarrierStepFailure>> {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const now = deps.clock.now();
  const marked = await deps.unitOfWork.runOnce<boolean, CarrierStepFailure>(
    market,
    input.delivery,
    async () =>
      ok((await deps.orders.saveFallbackOverCap(market, sellerOrderId.value, now)) === 'saved'),
  );
  if (!marked.ok) return marked;
  return ok(output(marked.value.handled, marked.value.handled && marked.value.value));
}
