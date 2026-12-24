import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  OrderCancelled,
  OrderPaid,
  OrderShipped,
  RefundSucceeded,
  SellerOrderAccepted,
  SellerOrderCancelled,
  SellerOrderDelivered,
  SellerOrderReady,
} from '../../../ordering';
import { CarrierDeliveryProgressed } from '../../../shipping';
import type {
  RecordDeliveryCosts,
  RecordDeliveryCostsInput,
} from '../../application/use-cases/record-delivery-costs.use-case';

type DeliveryCostsRequest = RecordDeliveryCostsInput['request'];

/** The subscriber names: also the `handler` of `reporting.inbox`. */
export const DELIVERY_COST_SUBSCRIBERS = {
  paid: 'reporting.delivery-cost-paid',
  accepted: 'reporting.delivery-cost-accepted',
  ready: 'reporting.delivery-cost-ready',
  courier: 'reporting.delivery-cost-courier',
  shipped: 'reporting.delivery-cost-shipped',
  delivered: 'reporting.delivery-cost-delivered',
  orderCancelled: 'reporting.delivery-cost-order-cancelled',
  sellerOrderCancelled: 'reporting.delivery-cost-seller-order-cancelled',
  refunded: 'reporting.delivery-cost-refunded',
} as const;

/**
 * Reporting's subscriptions for the delivery costs (delivery cost report, PR 1.3), apart from the
 * sales facts so that one failing never holds the other back. Entry adapters only: the ids of the
 * event and the Market's system-actor context go unchanged to `RecordDeliveryCosts`, which reads the
 * delivery again from its owners. Shipping's event says that a courier was booked, replaced,
 * cancelled or moved on: ordering has no event for the first three. A refusal throws, so the
 * delivery of the event is retried and, after its last attempt, dead-lettered with an alert.
 *
 * A fleet fee has no event yet: the nightly reconcile reads it. A courier invoice has its own
 * subscriptions (`courier-invoices.subscriptions.ts`).
 */
export function deliveryCostsSubscriptions(record: RecordDeliveryCosts): RegisteredSubscription[] {
  const run = async (
    name: string,
    request: DeliveryCostsRequest,
    delivery: EventDelivery,
    context: SubscriberContext,
  ): Promise<void> => {
    const result = await record.execute(context, { delivery, request });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  const one = (sellerOrderId: string): DeliveryCostsRequest => ({
    sellerOrderIds: [sellerOrderId],
  });
  const names = DELIVERY_COST_SUBSCRIBERS;
  return [
    subscription({
      name: names.paid,
      event: OrderPaid,
      handle: ({ payload }, delivery, context) =>
        run(names.paid, { sellerOrderIds: payload.sellerOrderIds }, delivery, context),
    }),
    subscription({
      name: names.accepted,
      event: SellerOrderAccepted,
      handle: ({ payload }, delivery, context) =>
        run(names.accepted, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.ready,
      event: SellerOrderReady,
      handle: ({ payload }, delivery, context) =>
        run(names.ready, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.courier,
      event: CarrierDeliveryProgressed,
      handle: ({ payload }, delivery, context) =>
        run(names.courier, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.shipped,
      event: OrderShipped,
      handle: ({ payload }, delivery, context) =>
        run(names.shipped, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.delivered,
      event: SellerOrderDelivered,
      handle: ({ payload }, delivery, context) =>
        run(names.delivered, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.orderCancelled,
      event: OrderCancelled,
      handle: ({ payload }, delivery, context) =>
        run(names.orderCancelled, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.sellerOrderCancelled,
      event: SellerOrderCancelled,
      handle: ({ payload }, delivery, context) =>
        run(names.sellerOrderCancelled, one(payload.sellerOrderId), delivery, context),
    }),
    subscription({
      name: names.refunded,
      event: RefundSucceeded,
      handle: ({ payload }, delivery, context) =>
        run(names.refunded, one(payload.sellerOrderId), delivery, context),
    }),
  ];
}
