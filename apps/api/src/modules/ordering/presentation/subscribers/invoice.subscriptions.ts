import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { PlanAdjustmentNotes } from '../../application/use-cases/plan-adjustment-notes.use-case';
import type { PlanInvoices } from '../../application/use-cases/plan-invoices.use-case';
import { OrderPaid, RefundSucceeded } from '../../domain/events';

export const PLAN_INVOICES_SUBSCRIBER = 'ordering.plan-invoices';
export const PLAN_ADJUSTMENT_NOTES_SUBSCRIBER = 'ordering.plan-adjustment-notes';

/**
 * Ordering's subscriptions to its own `ordering.order-paid.v1` (tax 3.1) and
 * `ordering.refund-succeeded.v1` (tax 3.2): the tasks from which the worker issues the invoices, and the
 * notes of refunds. A seller order has one task, and so has a refund: a repeated delivery changes
 * nothing and no inbox row is kept. A refusal or a fault throws and the delivery is retried.
 */
export function invoiceSubscriptions(
  plan: PlanInvoices,
  planNotes: PlanAdjustmentNotes,
): RegisteredSubscription[] {
  return [
    subscription({
      name: PLAN_INVOICES_SUBSCRIBER,
      event: OrderPaid,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await plan.execute(context, { orderId: event.payload.orderId });
        if (!result.ok) {
          throw new Error(`${PLAN_INVOICES_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: PLAN_ADJUSTMENT_NOTES_SUBSCRIBER,
      event: RefundSucceeded,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const { sellerOrderId } = event.payload;
        const result = await planNotes.execute(context, { sellerOrderId });
        if (!result.ok) {
          throw new Error(`${PLAN_ADJUSTMENT_NOTES_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
