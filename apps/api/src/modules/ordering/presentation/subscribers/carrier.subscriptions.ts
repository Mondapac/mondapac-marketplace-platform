import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import {
  CarrierDeliveryProgressed,
  DeliveryChargedOverCap,
  DeliveryFallbackOverCap,
} from '../../../shipping';
import type { CancelCarrierAfterRefund } from '../../application/use-cases/cancel-carrier-after-refund.use-case';
import type { BookAcceptedCarrierDelivery } from '../../application/use-cases/book-accepted-carrier-delivery.use-case';
import type { BookReadyCarrierDelivery } from '../../application/use-cases/book-ready-carrier-delivery.use-case';
import type { RecordCarrierProgress } from '../../application/use-cases/record-carrier-progress.use-case';
import type { RecordFallbackOverCap } from '../../application/use-cases/record-fallback-over-cap.use-case';
import { RefundSucceeded, SellerOrderAccepted, SellerOrderReady } from '../../domain/events';

/** The subscriber names: also the `handler` of `ordering.inbox`. */
export const BOOK_ACCEPTED_CARRIER_DELIVERY_SUBSCRIBER = 'ordering.book-accepted-carrier-delivery';
export const BOOK_READY_CARRIER_DELIVERY_SUBSCRIBER = 'ordering.book-ready-carrier-delivery';
export const RECORD_CARRIER_PROGRESS_SUBSCRIBER = 'ordering.record-carrier-progress';
export const CANCEL_CARRIER_AFTER_REFUND_SUBSCRIBER = 'ordering.cancel-carrier-after-refund';
export const RECORD_FALLBACK_OVER_CAP_SUBSCRIBER = 'ordering.record-fallback-over-cap';
export const RECORD_CHARGED_OVER_CAP_SUBSCRIBER = 'ordering.record-charged-over-cap';

/**
 * Ordering's subscriptions for the real-time carrier (SHP-02/03): its own
 * `ordering.seller-order-accepted.v1` hands a scheduled seller order to shipping's strategy once
 * it is accepted, by its seller or at payment (one process; the payment's own booking of
 * `ordering.book-carrier-deliveries` was removed in phase 2), and its own `ordering.seller-order-ready.v1` for instant and same-day
 * ones; shipping's `shipping.carrier-delivery-progressed.v1` records the shipment and the
 * delivery, and its own `ordering.refund-succeeded.v1` cancels the delivery of a seller order
 * refunded in full. Each passes the decoded ids, the delivery and the Market's system-actor
 * context unchanged to one `system` use case. A refusal throws, so the delivery is retried and,
 * after its last attempt, dead-lettered with an alert.
 */
export function carrierSubscriptions(
  bookAccepted: BookAcceptedCarrierDelivery,
  bookReady: BookReadyCarrierDelivery,
  record: RecordCarrierProgress,
  cancel: CancelCarrierAfterRefund,
  overCap: RecordFallbackOverCap,
): RegisteredSubscription[] {
  return [
    subscription({
      name: BOOK_ACCEPTED_CARRIER_DELIVERY_SUBSCRIBER,
      event: SellerOrderAccepted,
      handle: async (event, delivery, context) => {
        const result = await bookAccepted.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(
            `${BOOK_ACCEPTED_CARRIER_DELIVERY_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: BOOK_READY_CARRIER_DELIVERY_SUBSCRIBER,
      event: SellerOrderReady,
      handle: async (event, delivery, context) => {
        const result = await bookReady.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(
            `${BOOK_READY_CARRIER_DELIVERY_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: RECORD_CARRIER_PROGRESS_SUBSCRIBER,
      event: CarrierDeliveryProgressed,
      handle: async (event, delivery, context) => {
        const result = await record.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(`${RECORD_CARRIER_PROGRESS_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: CANCEL_CARRIER_AFTER_REFUND_SUBSCRIBER,
      event: RefundSucceeded,
      handle: async (event, delivery, context) => {
        const result = await cancel.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(
            `${CANCEL_CARRIER_AFTER_REFUND_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: RECORD_FALLBACK_OVER_CAP_SUBSCRIBER,
      event: DeliveryFallbackOverCap,
      handle: async (event, delivery, context) => {
        const result = await overCap.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(`${RECORD_FALLBACK_OVER_CAP_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: RECORD_CHARGED_OVER_CAP_SUBSCRIBER,
      event: DeliveryChargedOverCap,
      handle: async (event, delivery, context) => {
        const result = await overCap.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(`${RECORD_CHARGED_OVER_CAP_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
