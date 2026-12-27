import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { PlanInvoices } from '../../application/use-cases/plan-invoices.use-case';
import { OrderPaid } from '../../domain/events';

export const PLAN_INVOICES_SUBSCRIBER = 'ordering.plan-invoices';

/**
 * Ordering's subscription to its own `ordering.order-paid.v1` (tax 3.1): the tasks from which the
 * worker issues the invoices. A seller order has one task, so a repeated delivery changes nothing and
 * no inbox row is kept. A refusal or a fault throws and the delivery is retried.
 */
export function invoiceSubscriptions(plan: PlanInvoices): RegisteredSubscription[] {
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
  ];
}
