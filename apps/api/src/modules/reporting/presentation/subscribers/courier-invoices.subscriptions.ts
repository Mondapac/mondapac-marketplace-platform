import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  CourierInvoiceConfirmed,
  CourierInvoiceDisputeSettled,
  CourierInvoiceVoided,
} from '../../../shipping';
import type { RecordCourierInvoice } from '../../application/use-cases/record-courier-invoice.use-case';

/** The subscriber names: also the `handler` of `reporting.inbox`. */
export const COURIER_INVOICE_SUBSCRIBERS = {
  confirmed: 'reporting.courier-invoice-confirmed',
  voided: 'reporting.courier-invoice-voided',
  settled: 'reporting.courier-invoice-dispute-settled',
} as const;

/**
 * Reporting's subscriptions for courier invoices (delivery cost report, PR 3.3). Entry adapters only:
 * the id of the event and the Market's system-actor context go unchanged to `RecordCourierInvoice`,
 * which reads the invoice from shipping. A refusal throws, so the event is retried and, after its
 * last attempt, dead-lettered with an alert.
 */
export function courierInvoicesSubscriptions(
  record: RecordCourierInvoice,
): RegisteredSubscription[] {
  const run =
    (name: string) =>
    async (
      { payload }: { readonly payload: { readonly invoiceId: string } },
      delivery: EventDelivery,
      context: SubscriberContext,
    ): Promise<void> => {
      const result = await record.execute(context, { delivery, invoiceId: payload.invoiceId });
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
    };
  const names = COURIER_INVOICE_SUBSCRIBERS;
  return [
    subscription({
      name: names.confirmed,
      event: CourierInvoiceConfirmed,
      handle: run(names.confirmed),
    }),
    subscription({
      name: names.voided,
      event: CourierInvoiceVoided,
      handle: run(names.voided),
    }),
    subscription({
      name: names.settled,
      event: CourierInvoiceDisputeSettled,
      handle: run(names.settled),
    }),
  ];
}
