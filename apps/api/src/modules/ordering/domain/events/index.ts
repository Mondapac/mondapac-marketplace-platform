import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition, Id, PendingEvent, Temporal } from '@mondapac/shared-kernel';
import { REFUND_LIMIT_ALERTS } from '../refund-limits';

/** Where an order's store credit can wait for a person. */
export const ORDER_CREDIT_STEPS = ['refund'] as const;

/**
 * An order became paid (Phase 6 package 1, owner decision Q10): the money is captured and the
 * order is confirmed, once per order, in the unit that confirms it. Ids only: no email, name,
 * address or amount reaches the event. The Market is the envelope's. `notifications` reads the
 * order and the addresses at send time to mail the customer and each seller.
 */
export const OrderPaid = defineEvent({
  type: 'ordering.order-paid.v1',
  aggregateType: 'order',
  payload: {
    orderId: eventField.id(),
    sellerOrderIds: eventField.listOf(eventField.id()),
    sellerIds: eventField.listOf(eventField.id()),
  },
});

/**
 * An order was cancelled (promotions package T2): before payment (the page expired, the payment
 * failed, a later checkout of the customer superseded it, the provider failed) or by an admin.
 * Once per order, in the unit that cancels it. Ids only. `promotions` releases the discounts the
 * order had reserved (usage counters, budgets, a single-use code).
 */
export const OrderCancelled = defineEvent({
  type: 'ordering.order-cancelled.v1',
  aggregateType: 'order',
  payload: {
    orderId: eventField.id(),
  },
});

/** The {@link OrderCancelled} of an order just saved cancelled (`version` is the saved one). */
export function orderCancelledEvent(
  order: { readonly id: Id<'Order'>; readonly version: number },
  occurredAt: Temporal.Instant,
): PendingEvent {
  return OrderCancelled.record({
    aggregateId: order.id,
    aggregateVersion: order.version,
    occurredAt,
    payload: { orderId: order.id },
  });
}

/**
 * Store credit covers a whole order and is held for it (marketing 3.1c): there is no card, so no
 * payment event of Stripe will confirm the order. Once per order, in the unit that marks it
 * authorised. The order id only. Ordering's own subscriber confirms it.
 */
export const OrderCoveredByCredit = defineEvent({
  type: 'ordering.order-covered-by-credit.v1',
  aggregateType: 'order',
  payload: {
    orderId: eventField.id(),
  },
});

/** The {@link OrderCoveredByCredit} of an order just saved authorised (`version` is the saved one). */
export function orderCoveredByCreditEvent(
  order: { readonly id: Id<'Order'>; readonly version: number },
  occurredAt: Temporal.Instant,
): PendingEvent {
  return OrderCoveredByCredit.record({
    aggregateId: order.id,
    aggregateVersion: order.version,
    occurredAt,
    payload: { orderId: order.id },
  });
}

/**
 * A seller recorded the shipment of its part of a paid order (Phase 6 package 3), once per
 * seller order, in the unit that records it. Ids only: no carrier, tracking number, email or
 * address reaches the event; `notifications` reads them at send time to mail the customer.
 */
export const OrderShipped = defineEvent({
  type: 'ordering.order-shipped.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A seller told the platform that its part of a paid order is ready (delivery models, package 1),
 * once per seller order, in the unit that records it. The seller chooses no method and no provider:
 * the subscriber reads the buyer's `deliveryMethod` from the order, books a carrier for `instant`
 * and `same_day` and does nothing for `pickup` or `scheduled`. Ids only: no address, name, window
 * or amount reaches the event.
 */
export const SellerOrderReady = defineEvent({
  type: 'ordering.seller-order-ready.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A seller order was accepted (seller accept flow, owner decisions of 30 Nov 2026), once per
 * seller order, in the unit that records it: by its seller, or by the platform at payment where
 * the Market accepts automatically (the acceptance step off; one process). Ids only. Notifications mails the buyer
 * (phase 4); ordering books a scheduled courier once it is accepted
 * (`ordering.book-accepted-carrier-delivery`).
 */
export const SellerOrderAccepted = defineEvent({
  type: 'ordering.seller-order-accepted.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A paid seller order is still waiting for its seller's answer and its acceptance deadline is
 * close (seller accept flow, acceptance reminder, owner request of 30 Nov 2026): the minute job
 * writes it once per seller order, in the unit that stamps `accept_reminded_at`, when the
 * deadline is within the Market's reminder lead time (Settings > Order acceptance). Ids only:
 * no instant, amount or person. Notifications turns it into the seller's "Answer soon" notice.
 */
export const SellerOrderAcceptanceDueSoon = defineEvent({
  type: 'ordering.seller-order-acceptance-due-soon.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * One seller order was cancelled on its own (seller accept flow, owner decisions of 30 Nov 2026):
 * its seller rejected it before accepting, the buyer cancelled it before it was ready, or the
 * platform cancelled it because its seller did not answer by the acceptance deadline (`expired`,
 * phase 2), did not get the accepted order ready in time (`not-ready`), or its buyer did not
 * collect the ready pickup order in time (`uncollected`, part B2). Once per
 * seller order, in the unit that stamps it cancelled and writes its refund. Ids and the kind only:
 * no reason, amount or person. An admin's Cancel and refund of the whole order writes no such
 * event (its refunds' own events follow). Notifications mails the buyer and the seller (phase 4).
 */
export const SellerOrderCancelled = defineEvent({
  type: 'ordering.seller-order-cancelled.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
    kind: eventField.enumOf([
      'seller-rejected',
      'customer',
      'expired',
      'not-ready',
      'uncollected',
    ] as const),
  },
});

/**
 * Stripe confirmed a refund of one seller order (tax step 3), once per refund, in the unit that
 * marks it succeeded. Ids only: no amount, reason or line reaches the event. Ordering's own
 * subscriber cancels the real-time carrier delivery of a seller order refunded in full (SHP-03).
 */
export const RefundSucceeded = defineEvent({
  type: 'ordering.refund-succeeded.v1',
  aggregateType: 'refund',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    refundId: eventField.id(),
  },
});

/**
 * A paid seller order, or a succeeded refund of it (`refundId`), is done with the seller ledger (net
 * revenue, PR 2.2), once each, in the unit that marks it. `commission-payouts.ledger-recorded.v1`
 * comes before the mark, and a posting without rows (a refund the platform bears, free lines) has
 * none: only this says that ordering no longer waits. Ids only. The aggregate is the mark (a fresh
 * id, version 1): the versions of the seller order and of the refund belong to their own events.
 */
export const LedgerMarked = defineEvent({
  type: 'ordering.ledger-marked.v1',
  aggregateType: 'ledger-mark',
  payload: {
    markId: eventField.id(),
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    /** Set for a refund only. */
    refundId: eventField.optional(eventField.id()),
  },
});

/**
 * A seller order was delivered (Phase 5 package 6b): the carrier reported the parcel delivered, the
 * seller marked it delivered, or the buyer collected a pickup order; once per seller order, in the
 * unit that records it. Ids only: no instant, source, address or amount. `commission-payouts` is told
 * the delivery facts (the instant and who confirmed it) by ordering's own subscriber, which reads
 * them at handling time, so a late or repeated event acts on the stored state. Its aggregate
 * version is {@link SELLER_ORDER_EVENT_VERSION}.delivered, after ready and shipped.
 */
export const SellerOrderDelivered = defineEvent({
  type: 'ordering.seller-order-delivered.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
    /** Who confirmed the delivery, fixed at the moment it happened: the carrier's report or the seller's click. */
    source: eventField.enumOf(['carrier', 'seller-click'] as const),
  },
});

/**
 * A seller refund (units marked unavailable, order detail decision 6) was refused because it would
 * pass the seller's cap of refunds or amount in 24 hours (Hassan F2; owner decision 2026-11-11), or
 * because no cap is in force for the seller (`unset`: an admin must set the Market default).
 * At most once in 24 hours per seller; the aggregate version counts the seller's alerts. Ids and
 * the cap's kind only: no amount, order or customer. Notifications makes it an admin notice.
 */
export const SellerRefundLimitReached = defineEvent({
  type: 'ordering.seller-refund-limit-reached.v1',
  aggregateType: 'seller-refund-guard',
  payload: {
    sellerId: eventField.id(),
    limit: eventField.enumOf(REFUND_LIMIT_ALERTS),
  },
});

/** Why the automatic cancels of a store stand still; notifications shows it to the admins. */
export const CANCELS_HELD_CAUSES = ['store-hours', 'acceptance-rules'] as const;
export type CancelsHeldCause = (typeof CANCELS_HELD_CAUSES)[number];

/**
 * The automatic cancels wait because sellers cannot answer: one store's hours cannot be read, or the
 * Market's acceptance rules (then `sellerId` is one of the stores with a waiting order). At most once
 * a UTC day per store, and once per Market for the rules: the aggregate is the store or
 * {@link ACCEPTANCE_RULES_HOLD}, the version the day (`cancelsHeldDay`). Ids and the cause only.
 */
export const AutomaticCancelsHeld = defineEvent({
  type: 'ordering.automatic-cancels-held.v1',
  aggregateType: 'automatic-cancels-hold',
  payload: {
    sellerId: eventField.id(),
    cause: eventField.enumOf(CANCELS_HELD_CAUSES),
  },
});
/** The aggregate of a hold for the Market's acceptance rules: one fixed id, unique per Market. */
export const ACCEPTANCE_RULES_HOLD = '00000000-0000-7000-8000-000000000064' as Id;
/** Days since 1970: far above the versions of any other event whose aggregate is a seller. */
export const cancelsHeldDay = (at: Temporal.Instant): number =>
  Math.floor(at.epochMilliseconds / 86_400_000);

/**
 * The aggregate version of each event of one seller order (ids are unique per aggregate and
 * version in the outbox, I7). The steps happen at most once each and in this order, so no two
 * events of one seller order share a version. The seller's acceptance (1) comes before ready
 * (2); shipped (3) and delivered (4) follow. Before 30 Nov 2026 ready and shipped were both 1, so
 * a carrier pickup after a ready mark could never be written (the outbox refused the second
 * version 1); seller orders marked ready before then keep their version 1 ready event and take 3
 * and 4 after it. A cancellation of the seller order alone (5) ends it: nothing follows it. The
 * acceptance reminder (6) is written while the order waits for its seller, before the acceptance:
 * it only needs a version of its own, since versions are unique and need not follow time.
 */
export const SELLER_ORDER_EVENT_VERSION = {
  accepted: 1,
  ready: 2,
  shipped: 3,
  delivered: 4,
  cancelled: 5,
  acceptanceDueSoon: 6,
} as const;

/**
 * The store credit of an order could not be settled by the worker on its own (marketing 3.1b).
 * `refund`: the wallet refused the credit part of a refund, for example because the buyer's wallet
 * is closed; the refund waits and is tried once a day. Once per refund; the aggregate is the alert
 * itself. The order id and the step only: no customer, amount or refusal code. Notifications makes
 * it an admin notice.
 */
export const OrderCreditStuck = defineEvent({
  type: 'ordering.order-credit-stuck.v1',
  aggregateType: 'order-credit-alert',
  payload: {
    orderId: eventField.id(),
    step: eventField.enumOf(ORDER_CREDIT_STEPS),
  },
});

/**
 * The payment of an order is still not settled after many tries of the worker: the money is held but
 * could not be taken or confirmed, or Stripe cannot say what became of a payment. At most once for each
 * of the two; the worker goes on. The order id only. Notifications makes it an admin notice.
 */
export const OrderPaymentStuck = defineEvent({
  type: 'ordering.order-payment-stuck.v1',
  aggregateType: 'order-credit-alert',
  payload: {
    orderId: eventField.id(),
  },
});

/** Every event type ordering publishes, registered with the event catalogue at boot. */
export const ORDERING_EVENTS: readonly EventDefinition[] = [
  OrderPaid,
  OrderCancelled,
  OrderCoveredByCredit,
  OrderShipped,
  SellerOrderAccepted,
  SellerOrderAcceptanceDueSoon,
  SellerOrderCancelled,
  SellerOrderReady,
  SellerOrderDelivered,
  RefundSucceeded,
  SellerRefundLimitReached,
  AutomaticCancelsHeld,
  OrderCreditStuck,
  OrderPaymentStuck,
  LedgerMarked,
];
