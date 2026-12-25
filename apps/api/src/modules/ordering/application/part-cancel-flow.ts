import { Logger } from '@nestjs/common';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  cancelsOnlyUnaccepted,
  planPartCancel,
  type PartCancelKind,
  type PartCancelRefusal,
} from '../domain/cancel';
import { RefundRequested } from '../domain/audit';
import { SELLER_ORDER_EVENT_VERSION, SellerOrderCancelled } from '../domain/events';
import { REJECT_REASONS, type RejectReason, type SellerOrder } from '../domain/order';
import { collectDeadlineOf, readyDeadlineOf, type AcceptanceRules } from '../domain/acceptance';
import {
  planRefund,
  priceRefund,
  type Refund,
  type RefundRefusal,
  type RefundTarget,
} from '../domain/refund';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { isActingAsSession } from './acting-as';
import { holdBlockedOrders, sellersBlockedFromAnswering } from './cancel-hold-flow';
import type { OrderingDependencies } from './checkout-flow';
import { customerAccountId } from './customer-caller';
import type { SellerOrderCancellation } from './ports/order.repository';
import { parseIdField, refundView, settle, type RefundView } from './refund-flow';

// One seller order cancelled on its own (seller accept flow, phase 1; owner decisions of 30 Nov
// 2026): its seller rejects it before accepting, with a reason from a fixed list, or the buyer
// cancels it free of charge until it is ready. Every other seller order of the order is left as
// it is. The core is the admin's Cancel and refund (refund-flow.ts) narrowed to one part: the part
// must be paid, to ship, not ready and not cancelled (a rejection also not accepted); everything
// left of it is refunded with the loss on the seller (its ledger share is reversed; for the
// buyer's cancel the platform loses only the card fee); its stock goes back to inventory (the
// worker, as for an admin's cancel) and a booked carrier is cancelled once Stripe confirms the
// refund (cancel-carrier-after-refund). Behind the Market switch `tax.refundCredit.enabled`.
//
// One unit decides the race with a ready mark, an acceptance or another cancel: the guarded
// stamp (`markSellerOrderCancelled`) takes the seller order's row lock first, then the refund
// raises the refunded sum under the same lock, then the event is written. Any refusal rolls all
// of it back. Stripe is called after the unit commits, as for every refund.

const logger = new Logger('OrderingPartCancel');

export type PartCancelFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The Market switch `tax.refundCredit.enabled` is off. */
  | { readonly code: 'ordering.refund-disabled' }
  /** The seller's own seller order (or the buyer's own order) is not found. */
  | { readonly code: 'ordering.seller-order-not-found' }
  | { readonly code: 'ordering.order-not-found' }
  | PartCancelRefusal
  | Exclude<RefundRefusal, { readonly code: 'ordering.refund-exceeds' }>
  /** Something changed meanwhile (a refund, a ready mark): read again and retry. */
  | { readonly code: 'conflict.retry' }
  /** `tax` could not work out the tax reversed: nothing was written. */
  | { readonly code: 'ordering.refund-tax-unavailable' };

/** The cancelled seller order and its refund (null when nothing was left to give back). */
export interface PartCancelView {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly cancelledAt: Temporal.Instant;
  readonly cancelKind: PartCancelKind;
  readonly rejectReason: RejectReason | null;
  /** `succeeded`, `pending` (the worker settles it) or `failed` (an admin refunds it by hand). */
  readonly refund: RefundView | null;
}

/** The seller's rejection: the seller order and a reason from the fixed list (decision Q3). */
export async function sellerRejectOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown; readonly reason: unknown },
): Promise<Result<PartCancelView, PartCancelFailure>> {
  const actor = context.actor;
  // No Login-as-Seller session moves money (order detail decision 6).
  if (actor.kind !== 'authenticated' || actor.population !== 'seller' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const seller = typeof actor.sellerId === 'string' ? parseId<'Seller'>(actor.sellerId) : null;
  if (seller === null || !seller.ok) return err({ code: 'access.denied' });
  if (!deps.policy.refundsEnabled(context.market)) return err({ code: 'ordering.refund-disabled' });
  const sellerOrderId = parseIdField<'SellerOrder'>(input?.sellerOrderId, 'sellerOrderId');
  const reason = input?.reason;
  const fields = [
    ...(typeof sellerOrderId === 'string' ? [] : [sellerOrderId]),
    ...((REJECT_REASONS as readonly unknown[]).includes(reason)
      ? []
      : [{ path: 'reason', code: reason === undefined || reason === null ? 'required' : 'value' }]),
  ];
  if (fields.length > 0 || typeof sellerOrderId !== 'string') {
    return err({ code: 'validation.failed', fields });
  }
  return cancelPart(deps, context, {
    kind: 'seller-rejected',
    rejectReason: reason as RejectReason,
    actor: { population: 'seller', accountId: actor.accountId },
    // The refund target first, then the seller order (see `PartRead`).
    read: async () => {
      const target = await deps.refunds.findSellerTarget(
        context.market,
        sellerOrderId,
        seller.value,
      );
      if (target === null) return null;
      const record = await deps.orders.findForSeller(context.market, seller.value, sellerOrderId);
      return record === null
        ? null
        : { orderId: record.orderId, sellerOrder: record.sellerOrder, target };
    },
    notFound: { code: 'ordering.seller-order-not-found' },
  });
}

/** The buyer cancels one seller order of their own paid order, until it is ready. */
export async function customerCancelSellerOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderId: unknown },
): Promise<Result<PartCancelView, PartCancelFailure>> {
  const accountId = customerAccountId(context);
  if (accountId === null || isActingAsSession(context.actor)) return err({ code: 'access.denied' });
  if (!deps.policy.refundsEnabled(context.market)) return err({ code: 'ordering.refund-disabled' });
  const orderId = parseIdField<'Order'>(input?.orderId, 'orderId');
  const sellerOrderId = parseIdField<'SellerOrder'>(input?.sellerOrderId, 'sellerOrderId');
  if (typeof orderId !== 'string' || typeof sellerOrderId !== 'string') {
    return err({
      code: 'validation.failed',
      fields: [
        ...(typeof orderId === 'string' ? [] : [orderId]),
        ...(typeof sellerOrderId === 'string' ? [] : [sellerOrderId]),
      ],
    });
  }
  return cancelPart(deps, context, {
    kind: 'customer',
    rejectReason: null,
    actor: { population: 'customer', accountId },
    // The refund target first, then the order (see `PartRead`). The target is only read here,
    // never answered: another customer's order is refused below exactly as an unknown one.
    read: async () => {
      const target = await deps.refunds.findTarget(context.market, sellerOrderId, orderId);
      if (target === null) return null;
      const order = await deps.orders.findById(context.market, orderId);
      // Another customer's order is not found: the same answer as no order at all.
      if (order === null || order.accountId !== accountId) return null;
      const sellerOrder = order.sellerOrders.find((s) => s.id === sellerOrderId);
      return sellerOrder === undefined ? null : { orderId, sellerOrder, target };
    },
    notFound: { code: 'ordering.order-not-found' },
  });
}

/**
 * The platform cancels one seller order whose seller did not answer by its acceptance deadline
 * (seller accept flow, phase 2; owner decisions Q1 and Q5 of 30 Nov 2026): the same core as a
 * rejection, with the kind `expired`, the refund reason `acceptance-expired`, the loss on the
 * seller and the system as the actor. Only the deadline job calls it, under the system actor of
 * one Market. The guarded stamp refuses a seller order accepted meanwhile (an acceptance that
 * commits first wins; `ordering.seller-order-accepted`), and a deadline that has not passed is
 * refused before anything is written (`ordering.acceptance-not-due`).
 */
export async function expireUnansweredSellerOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: Id<'Order'>; readonly sellerOrderId: Id<'SellerOrder'> },
): Promise<
  Result<PartCancelView, PartCancelFailure | { readonly code: 'ordering.acceptance-not-due' }>
> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  if (!deps.policy.refundsEnabled(context.market)) return err({ code: 'ordering.refund-disabled' });
  const { orderId, sellerOrderId } = input;
  const now = deps.clock.now();
  let notDue = false;
  const result = await cancelPart(deps, context, {
    kind: 'expired',
    rejectReason: null,
    actor: { population: 'system', accountId: null },
    // The refund target first, then the order (see `PartRead`).
    read: async () => {
      const target = await deps.refunds.findTarget(context.market, sellerOrderId, orderId);
      if (target === null) return null;
      const order = await deps.orders.findById(context.market, orderId);
      const sellerOrder = order?.sellerOrders.find((s) => s.id === sellerOrderId);
      if (sellerOrder === undefined) return null;
      // Never before the deadline: a seller order without one, or whose deadline is still ahead,
      // is left to its seller.
      if (
        sellerOrder.cancelledAt === null &&
        (sellerOrder.acceptBy === null || Temporal.Instant.compare(sellerOrder.acceptBy, now) > 0)
      ) {
        notDue = true;
        return null;
      }
      return { orderId, sellerOrder, target };
    },
    notFound: { code: 'ordering.seller-order-not-found' },
  });
  return notDue ? err({ code: 'ordering.acceptance-not-due' }) : result;
}

/**
 * The platform cancels one accepted seller order that is still not ready long after its ready-by
 * promise (seller accept flow, phase 2; owner decision Q4): `readyGraceHours` past it, by the
 * Market's acceptance rules (`readyDeadlineOf`). The same core as a rejection, with the kind
 * `not-ready`, the refund reason `not-ready-in-time`, the loss on the seller and the system as the
 * actor. Only the deadline job calls it. A ready mark that commits first wins under the row lock
 * (`ordering.cancel-too-late`), and a deadline still ahead is refused before anything is written
 * (`ordering.ready-not-due`). One process (owner decision of 30 Nov 2026): an order accepted at
 * payment, while the Market's acceptance step is off, is held to the same deadline.
 */
export async function cancelOverdueSellerOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: Id<'Order'>; readonly sellerOrderId: Id<'SellerOrder'> },
): Promise<
  Result<PartCancelView, PartCancelFailure | { readonly code: 'ordering.ready-not-due' }>
> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  if (!deps.policy.refundsEnabled(context.market)) return err({ code: 'ordering.refund-disabled' });
  const rules = await deps.policy.acceptanceRules(context);
  if (rules === null) return err({ code: 'ordering.ready-not-due' });
  const { orderId, sellerOrderId } = input;
  const now = deps.clock.now();
  let notDue = false;
  const result = await cancelPart(deps, context, {
    kind: 'not-ready',
    rejectReason: null,
    actor: { population: 'system', accountId: null },
    // The refund target first, then the order (see `PartRead`).
    read: async () => {
      const target = await deps.refunds.findTarget(context.market, sellerOrderId, orderId);
      if (target === null) return null;
      const order = await deps.orders.findById(context.market, orderId);
      const sellerOrder = order?.sellerOrders.find((s) => s.id === sellerOrderId);
      if (sellerOrder === undefined) return null;
      if (sellerOrder.cancelledAt === null && sellerOrder.readyAt === null) {
        const deadline = readyDeadlineOf(sellerOrder, rules.readyGraceHours);
        if (deadline === null || Temporal.Instant.compare(deadline, now) > 0) {
          notDue = true;
          return null;
        }
      }
      return { orderId, sellerOrder, target };
    },
    notFound: { code: 'ordering.seller-order-not-found' },
  });
  return notDue ? err({ code: 'ordering.ready-not-due' }) : result;
}

/**
 * The platform cancels one ready pickup seller order its buyer has not collected long after it was
 * ready (seller accept flow, phase 2, part B2; owner decision "pickup not collected: auto-cancel and
 * full refund after 24 h, loss on the seller"): `readyGraceHours` (the Market's
 * `order-ready-grace-hours`, AU 24) past its ready mark (`collectDeadlineOf`). The same core as the
 * other platform cancels, with the kind `uncollected`, the refund reason `not-collected`, the loss
 * on the seller and the system as the actor. Only the deadline job calls it. A handover with the
 * buyer's code that commits first wins under the row lock (`ordering.cancel-too-late`); once the
 * cancel commits the pickup code is dead (`awaitsHandover`). A deadline still ahead is refused
 * before anything is written (`ordering.collect-not-due`). The stock goes back to inventory like
 * every cancel's (the worker): the goods are still at the shop.
 */
export async function cancelUncollectedPickup(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: Id<'Order'>; readonly sellerOrderId: Id<'SellerOrder'> },
): Promise<
  Result<PartCancelView, PartCancelFailure | { readonly code: 'ordering.collect-not-due' }>
> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  if (!deps.policy.refundsEnabled(context.market)) return err({ code: 'ordering.refund-disabled' });
  const rules = await deps.policy.acceptanceRules(context);
  if (rules === null) return err({ code: 'ordering.collect-not-due' });
  const { orderId, sellerOrderId } = input;
  const now = deps.clock.now();
  let notDue = false;
  const result = await cancelPart(deps, context, {
    kind: 'uncollected',
    rejectReason: null,
    actor: { population: 'system', accountId: null },
    // The refund target first, then the order (see `PartRead`).
    read: async () => {
      const target = await deps.refunds.findTarget(context.market, sellerOrderId, orderId);
      if (target === null) return null;
      const order = await deps.orders.findById(context.market, orderId);
      const sellerOrder = order?.sellerOrders.find((s) => s.id === sellerOrderId);
      if (sellerOrder === undefined) return null;
      // Only a pickup still waiting for its buyer has a deadline; anything else (collected,
      // cancelled, not a pickup) goes on to the core, which answers why it is not cancelled.
      const deadline = collectDeadlineOf(sellerOrder, rules.readyGraceHours);
      if (deadline !== null && Temporal.Instant.compare(deadline, now) > 0) {
        notDue = true;
        return null;
      }
      return { orderId, sellerOrder, target };
    },
    notFound: { code: 'ordering.seller-order-not-found' },
  });
  return notDue ? err({ code: 'ordering.collect-not-due' }) : result;
}

/**
 * The caller's seller order and its refund target. The read unit is READ COMMITTED, so each query
 * sees its own snapshot, and a cancel (or rejection) that commits between the two is seen by one
 * and not the other. A cancel writes its stamp and its pending refund in one unit, so the reads go
 * target first, seller order second: a cancel that lands between them shows the seller order
 * cancelled (`ordering.seller-order-cancelled`, or the same answer again for a repeat of the same
 * cancel). Read the other way round, the seller order looked open while the target already held
 * the other cancel's pending refund, and the loser of the race got `ordering.refund-in-progress`
 * for a seller order that was in fact cancelled (main red at 7d46b6f, 30 Nov 2026).
 */
interface PartRead {
  readonly orderId: Id<'Order'>;
  readonly sellerOrder: SellerOrder;
  readonly target: RefundTarget;
}

async function cancelPart(
  deps: OrderingDependencies,
  context: CallContext,
  how: {
    readonly kind: PartCancelKind;
    readonly rejectReason: RejectReason | null;
    readonly actor: Refund['actor'];
    /** The caller's own seller order and its refund target, or null (not found). */
    readonly read: () => Promise<PartRead | null>;
    readonly notFound: {
      readonly code: 'ordering.seller-order-not-found' | 'ordering.order-not-found';
    };
  },
): Promise<Result<PartCancelView, PartCancelFailure>> {
  const { market } = context;
  let outcome: string = 'cancelled';
  const log = (sellerOrderId: string | null) =>
    logger.log({
      msg: 'ordering.seller-order-cancel',
      kind: how.kind,
      outcome,
      sellerOrderId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });

  const read = await deps.unitOfWork.run<PartRead, PartCancelFailure>(
    market,
    async () => {
      const found = await how.read();
      return found === null ? err(how.notFound) : ok(found);
    },
    { readOnly: true },
  );
  if (!read.ok) {
    outcome = read.error.code;
    log(null);
    return read;
  }
  const { orderId, sellerOrder, target } = read.value;
  // A repeat (a second click, another tab) of the same cancellation answers the same state.
  if (sellerOrder.cancelledAt !== null && sellerOrder.cancelKind === how.kind) {
    outcome = 'already-cancelled';
    log(sellerOrder.id);
    return ok(
      viewOf(
        orderId,
        sellerOrder.id,
        sellerOrder.cancelledAt,
        { kind: how.kind, rejectReason: sellerOrder.rejectReason },
        null,
      ),
    );
  }
  const planned = planPartCancel(
    {
      target,
      fulfilment: sellerOrder.fulfilment,
      ready: sellerOrder.readyAt !== null,
      accepted: sellerOrder.acceptedAt !== null,
      cancelled: sellerOrder.cancelledAt !== null,
      pickup: sellerOrder.deliveryMethod === 'pickup',
    },
    how.kind,
  );
  if (!planned.ok) {
    outcome = planned.error.code;
    log(sellerOrder.id);
    return err(planned.error);
  }

  const now = deps.clock.now();
  let refund: Refund | null = null;
  if (planned.request !== null) {
    const plan = planRefund(target, planned.request);
    if (!plan.ok) {
      // Cannot happen from a valid plan, except a fee or line without frozen tax.
      outcome = plan.error.code;
      log(sellerOrder.id);
      return err(
        plan.error.code === 'ordering.refund-exceeds' ? { code: 'conflict.retry' } : plan.error,
      );
    }
    const reversed = await deps.tax.reverseRefundTax(context, {
      lines: plan.plan.lines.map(({ line, unitsBefore, units }) => ({
        tax: line.taxAmount!,
        quantity: line.quantity,
        unitsBefore,
        units,
      })),
      charges: plan.plan.shipping === null ? [] : [plan.plan.shipping],
    });
    if (!reversed.ok) {
      outcome = 'ordering.refund-tax-unavailable';
      log(sellerOrder.id);
      return err({ code: 'ordering.refund-tax-unavailable' });
    }
    const refundId = deps.ids.next<'Refund'>();
    refund = priceRefund(target, plan.plan, reversed.value, {
      id: refundId,
      reason: planned.request.reason,
      lossBearer: planned.request.lossBearer,
      lossReasonCode: planned.request.lossReasonCode,
      actor: how.actor,
      stripeIdempotencyKey: `refund-${refundId}`,
      requestedAt: now,
    });
    if (refund === null) {
      outcome = 'conflict.retry';
      log(sellerOrder.id);
      return err({ code: 'conflict.retry' });
    }
  }

  const cancellation: SellerOrderCancellation =
    how.kind === 'seller-rejected'
      ? { kind: 'seller-rejected', rejectReason: how.rejectReason!, at: now }
      : { kind: how.kind, at: now };
  const written = await deps.unitOfWork.run<true, PartCancelFailure>(market, async () => {
    // The stamp takes the row lock first: a ready mark, an acceptance or another cancel that
    // committed before it makes it match nothing, and none can commit after it.
    if (
      (await deps.orders.markSellerOrderCancelled(market, sellerOrder.id, cancellation)) !== 'saved'
    ) {
      return err(await whyNotCancelled(deps, context, orderId, sellerOrder.id, how.kind));
    }
    if (refund !== null) {
      // The refunded sum read before the stamp must still hold: a refund written meanwhile
      // (an unavailable unit, an admin's refund) refuses it, and everything rolls back.
      if ((await deps.refunds.reserve(market, refund, target.refunded)) === 'stale') {
        return err({ code: 'conflict.retry' } as const);
      }
      await deps.audit.record(
        context,
        RefundRequested.entry(refund.id, {
          after: {
            sellerOrderId: refund.sellerOrderId,
            amount: money(refund.gross, refund.currency),
            credit: refund.credit === 0n ? null : money(refund.credit, refund.currency),
            tax: refund.tax === 0n ? null : money(refund.tax, refund.currency),
            reason: refund.reason,
            lossBearer: refund.lossBearer,
            lossReasonCode: refund.lossReasonCode,
            lineCount: refund.lines.length,
          },
        }),
      );
    }
    try {
      await deps.outbox.append(context, [
        SellerOrderCancelled.record({
          aggregateId: sellerOrder.id,
          aggregateVersion: SELLER_ORDER_EVENT_VERSION.cancelled,
          occurredAt: now,
          payload: {
            orderId,
            sellerOrderId: sellerOrder.id,
            sellerId: sellerOrder.sellerId,
            kind: how.kind,
          },
        }),
      ]);
    } catch (error) {
      if (error instanceof OutboxWriteRefusedError) return err({ code: 'conflict.retry' } as const);
      throw error;
    }
    return ok(true as const);
  });
  if (!written.ok) {
    outcome = written.error.code;
    log(sellerOrder.id);
    return written;
  }

  let refundAnswer: RefundView | null = null;
  if (refund !== null) {
    const settled = await settle(deps, context, refund, target.paymentIntentId!);
    refundAnswer = refundView(settled.refund, settled.creditNoteId);
    outcome = `cancelled-refund-${settled.state}`;
  }
  log(sellerOrder.id);
  return ok(viewOf(orderId, sellerOrder.id, now, how, refundAnswer));
}

/**
 * Why the guarded stamp matched nothing, read under the unit that is about to roll back: the
 * seller order moved on (ready or left the shop), was accepted (a rejection), was cancelled, or
 * something else changed (retry).
 */
async function whyNotCancelled(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
  kind: PartCancelKind,
): Promise<PartCancelFailure> {
  const order = await deps.orders.findById(context.market, orderId);
  const current = order?.sellerOrders.find((s) => s.id === sellerOrderId);
  if (current === undefined) return { code: 'conflict.retry' };
  if (current.cancelledAt !== null) return { code: 'ordering.seller-order-cancelled' };
  if (kind === 'uncollected') {
    // Collected with the buyer's code first: the handover won.
    if (current.fulfilment !== 'to-ship') return { code: 'ordering.cancel-too-late' };
    return current.deliveryMethod === 'pickup' && current.readyAt !== null
      ? { code: 'conflict.retry' }
      : { code: 'ordering.pickup-not-waiting' };
  }
  if (current.fulfilment !== 'to-ship' || current.readyAt !== null) {
    return { code: 'ordering.cancel-too-late' };
  }
  if (cancelsOnlyUnaccepted(kind) && current.acceptedAt !== null) {
    return { code: 'ordering.seller-order-accepted' };
  }
  if (kind === 'not-ready' && current.acceptedAt === null) {
    return { code: 'ordering.seller-order-not-accepted' };
  }
  return { code: 'conflict.retry' };
}

function viewOf(
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
  cancelledAt: Temporal.Instant,
  how: { readonly kind: PartCancelKind; readonly rejectReason: RejectReason | null },
  refund: RefundView | null,
): PartCancelView {
  return {
    orderId,
    sellerOrderId,
    cancelledAt,
    cancelKind: how.kind,
    rejectReason: how.kind === 'seller-rejected' ? how.rejectReason : null,
    refund,
  };
}

/** At most this many expired seller orders per Market per run; the next run takes the rest. */
export const EXPIRE_BATCH = 25;

/** What one run of the deadline job did, for its log line. */
export interface AcceptanceExpiry {
  /** Seller orders cancelled and refunded (or with nothing left to refund). */
  readonly expired: number;
  /** Seller orders answered (accepted, ready, or cancelled another way) between the read and the stamp. */
  readonly answered: number;
  /** Seller orders left for the next run, with why (a refund in progress, a conflict, ...). */
  readonly skipped: readonly { readonly sellerOrderId: string; readonly code: string }[];
  /**
   * Due seller orders the job left alone because the Market's refunds are switched off (up to
   * one batch; the deadline job only, BUG-F02): the job's log warns, so a switch left off is not
   * silent. Absent when the switch is on or none is due.
   */
  readonly heldRefundsOff?: number;
  /**
   * Seller orders whose deadline was moved later because their seller cannot answer: the Market's
   * acceptance rules or the store's hours cannot be read. The job warns and the admins are told.
   */
  readonly heldUnreadable?: number;
}

/** What a seller gets at least, after a fault that kept them from answering an order. */
const FRESH_ANSWER_MINUTES = 30;
/** Moved in steps, so that an order is written once in this time and not at every run. */
const HOLD_STEP_MINUTES = 5;
/** What one run reads while store hours count; one read of schedules takes at most 100 stores. */
const HOLD_BATCH = 100;

/**
 * The deadline job's side (`ordering.expire-unanswered-orders`, seller accept flow, phase 2): every
 * paid seller order whose seller did not accept or reject it by its deadline is cancelled and
 * refunded in full, one unit each (`expireUnansweredSellerOrder`). Runs whatever the acceptance
 * switch says now, so an order that got a deadline while the step was on still expires after it
 * is switched off. Off (`tax.refundCredit.enabled`): cancels nothing, and the orders wait; how
 * many are due is answered (`heldRefundsOff`) for the job's warning.
 *
 * An order whose seller cannot answer, because the Market's rules or the store's hours cannot be
 * read (Accept answers 503 then), is never cancelled. As long as that lasts its deadline is kept at
 * least {@link FRESH_ANSWER_MINUTES} ahead, so the seller has that long once it is over.
 */
export async function expireUnansweredSellerOrders(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<AcceptanceExpiry, never>> {
  const none: AcceptanceExpiry = { expired: 0, answered: 0, skipped: [] };
  const refundsOn = deps.policy.refundsEnabled(context.market);
  const now = deps.clock.now();
  const rules = await readRules(deps, context);
  // With the rules read and the switch off no store's hours are asked for, here or at Accept.
  const mayBeBlocked = refundsOn && (rules === null || rules.storeHoursEnabled);
  const until = mayBeBlocked ? now.add({ minutes: FRESH_ANSWER_MINUTES }) : now;
  const due = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findAcceptanceExpired>>,
    never
  >(
    context.market,
    async () =>
      ok(
        await deps.orders.findAcceptanceExpired(
          context.market,
          until,
          mayBeBlocked ? HOLD_BATCH : EXPIRE_BATCH,
        ),
      ),
    { readOnly: true },
  );
  if (!due.ok) return ok(none);
  // Off: nothing is cancelled, but the due orders are counted, for the job's warning (BUG-F02).
  if (!refundsOn)
    return ok(due.value.length === 0 ? none : { ...none, heldRefundsOff: due.value.length });
  const blocked = mayBeBlocked
    ? await sellersBlockedFromAnswering(deps, context, rules, due.value)
    : new Set<Id<'Seller'>>();
  const held = due.value.filter(({ sellerId }) => blocked.has(sellerId));
  await holdBlockedOrders(deps, context, rules, held, {
    deadline: 'accept',
    until: until.add({ minutes: HOLD_STEP_MINUTES }),
  });
  let expired = 0;
  let answered = 0;
  const skipped: { sellerOrderId: string; code: string }[] = [];
  const expiredNow = due.value.filter(
    ({ sellerId, acceptBy }) =>
      !blocked.has(sellerId) && Temporal.Instant.compare(acceptBy, now) <= 0,
  );
  for (const entry of expiredNow.slice(0, EXPIRE_BATCH)) {
    const result = await expireUnansweredSellerOrder(deps, context, entry);
    if (result.ok) expired += 1;
    else if (
      result.error.code === 'ordering.seller-order-accepted' ||
      result.error.code === 'ordering.seller-order-cancelled' ||
      result.error.code === 'ordering.cancel-too-late'
    ) {
      answered += 1;
    } else skipped.push({ sellerOrderId: entry.sellerOrderId, code: result.error.code });
  }
  return ok({ expired, answered, skipped, ...heldOf(held.length) });
}

const heldOf = (count: number) => (count === 0 ? {} : { heldUnreadable: count });

/** The Market's acceptance rules as Accept reads them: a failed read is null, never "off". */
async function readRules(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<AcceptanceRules | null> {
  try {
    return await deps.policy.acceptanceRules(context);
  } catch {
    return null;
  }
}

/**
 * The second deadline job's side (`ordering.cancel-unready-orders`, seller accept flow, phase 2;
 * owner decision Q4): every accepted seller order still not ready `readyGraceHours` past its
 * ready-by promise is cancelled and refunded in full, one unit each (`cancelOverdueSellerOrder`).
 * Every accepted order, by its seller or at payment (one process). Off (`tax.refundCredit.enabled`), or
 * acceptance settings that cannot be read: cancels nothing this run. The ready mark of a pickup needs
 * those settings and the store's hours, so a pickup that cannot be marked is held as an unanswered
 * order is. While the settings cannot be read that is only a pickup with a stored deadline: the grace
 * of any other is one of those settings, and a guess could take time away.
 */
export async function cancelOverdueSellerOrders(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<AcceptanceExpiry, never>> {
  const none: AcceptanceExpiry = { expired: 0, answered: 0, skipped: [] };
  if (!deps.policy.refundsEnabled(context.market)) return ok(none);
  const rules = await readRules(deps, context);
  // Before the overdue ones are read: a pickup held here is not due any more.
  const heldAhead =
    rules === null || rules.storeHoursEnabled ? await holdBlockedPickups(deps, context, rules) : 0;
  if (rules === null) return ok({ ...none, ...heldOf(heldAhead) });
  const due = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findReadyOverdue>>,
    never
  >(
    context.market,
    async () =>
      ok(
        await deps.orders.findReadyOverdue(
          context.market,
          deps.clock.now(),
          rules.readyGraceHours,
          EXPIRE_BATCH,
        ),
      ),
    { readOnly: true },
  );
  if (!due.ok) return ok({ ...none, ...heldOf(heldAhead) });
  // Those left are the pickups without a stored deadline.
  const pickups = due.value.filter(({ pickup }) => pickup);
  const blocked = rules.storeHoursEnabled
    ? await sellersBlockedFromAnswering(deps, context, rules, pickups)
    : new Set<Id<'Seller'>>();
  const held = pickups.filter(({ sellerId }) => blocked.has(sellerId));
  await holdBlockedOrders(deps, context, rules, held, {
    deadline: 'ready',
    until: deps.clock.now().add({ minutes: FRESH_ANSWER_MINUTES + HOLD_STEP_MINUTES }),
  });
  let expired = 0;
  let answered = 0;
  const skipped: { sellerOrderId: string; code: string }[] = [];
  for (const entry of due.value.filter((entry) => !held.includes(entry))) {
    const result = await cancelOverdueSellerOrder(deps, context, entry);
    if (result.ok) expired += 1;
    else if (
      result.error.code === 'ordering.seller-order-cancelled' ||
      result.error.code === 'ordering.cancel-too-late'
    ) {
      answered += 1;
    } else skipped.push({ sellerOrderId: entry.sellerOrderId, code: result.error.code });
  }
  return ok({ expired, answered, skipped, ...heldOf(heldAhead + held.length) });
}

/** Keeps the stored ready deadline of every pickup that cannot be marked ready now ahead. */
async function holdBlockedPickups(
  deps: OrderingDependencies,
  context: CallContext,
  rules: AcceptanceRules | null,
): Promise<number> {
  const until = deps.clock.now().add({ minutes: FRESH_ANSWER_MINUTES });
  const near = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findPickupsReadyDueBy>>,
    never
  >(
    context.market,
    async () => ok(await deps.orders.findPickupsReadyDueBy(context.market, until, HOLD_BATCH)),
    { readOnly: true },
  );
  if (!near.ok) return 0;
  const blocked = await sellersBlockedFromAnswering(deps, context, rules, near.value);
  const held = near.value.filter(({ sellerId }) => blocked.has(sellerId));
  await holdBlockedOrders(deps, context, rules, held, {
    deadline: 'ready',
    until: until.add({ minutes: HOLD_STEP_MINUTES }),
  });
  return held.length;
}

/**
 * The pickup deadline job's side (`ordering.cancel-uncollected-pickups`, seller accept flow, phase
 * 2, part B2): every ready pickup seller order its buyer has not collected `readyGraceHours` after
 * it was ready is cancelled and refunded in full, on the seller, one unit each
 * (`cancelUncollectedPickup`). Off (`tax.refundCredit.enabled`), or acceptance settings that cannot
 * be read: does nothing this run, and the orders wait.
 */
export async function cancelUncollectedPickups(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<AcceptanceExpiry, never>> {
  const none: AcceptanceExpiry = { expired: 0, answered: 0, skipped: [] };
  const rules = await deps.policy.acceptanceRules(context);
  if (!deps.policy.refundsEnabled(context.market) || rules === null) return ok(none);
  const due = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findPickupUncollected>>,
    never
  >(
    context.market,
    async () =>
      ok(
        await deps.orders.findPickupUncollected(
          context.market,
          deps.clock.now(),
          rules.readyGraceHours,
          EXPIRE_BATCH,
        ),
      ),
    { readOnly: true },
  );
  if (!due.ok) return ok(none);
  let expired = 0;
  let answered = 0;
  const skipped: { sellerOrderId: string; code: string }[] = [];
  for (const entry of due.value) {
    const result = await cancelUncollectedPickup(deps, context, entry);
    if (result.ok) expired += 1;
    else if (
      result.error.code === 'ordering.seller-order-cancelled' ||
      result.error.code === 'ordering.cancel-too-late'
    ) {
      // Collected (or cancelled another way) between the read and the stamp.
      answered += 1;
    } else skipped.push({ sellerOrderId: entry.sellerOrderId, code: result.error.code });
  }
  return ok({ expired, answered, skipped });
}
