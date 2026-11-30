import { Logger } from '@nestjs/common';
import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { planPartCancel, type PartCancelKind, type PartCancelRefusal } from '../domain/cancel';
import { RefundRequested } from '../domain/audit';
import { SELLER_ORDER_EVENT_VERSION, SellerOrderCancelled } from '../domain/events';
import { REJECT_REASONS, type RejectReason, type SellerOrder } from '../domain/order';
import {
  planRefund,
  priceRefund,
  type Refund,
  type RefundRefusal,
  type RefundTarget,
} from '../domain/refund';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { isActingAsSession } from './acting-as';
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
      : { kind: 'customer', at: now };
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
  if (current.fulfilment !== 'to-ship' || current.readyAt !== null) {
    return { code: 'ordering.cancel-too-late' };
  }
  if (kind === 'seller-rejected' && current.acceptedAt !== null) {
    return { code: 'ordering.seller-order-accepted' };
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
