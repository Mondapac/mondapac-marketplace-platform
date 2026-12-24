import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  recordCourierInvoiceFromEvent,
  type CourierInvoiceFailure,
  type CourierInvoicesDependencies,
} from '../courier-invoices-sync';

export interface RecordCourierInvoiceInput {
  readonly delivery: EventDelivery;
  readonly invoiceId: string;
}

/**
 * `reporting.record-courier-invoice` (delivery cost report, PR 3.3): the handler of the events of a
 * courier invoice that was confirmed, voided after that, or had a dispute settled. Rule `system`.
 * Records the invoice and leaves its deliveries to `reporting.sync-courier-invoices`.
 */
export class RecordCourierInvoice extends UseCase<
  RecordCourierInvoiceInput,
  { readonly handled: boolean },
  CourierInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-courier-invoice',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoicesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RecordCourierInvoiceInput,
  ): Promise<Result<{ readonly handled: boolean }, CourierInvoiceFailure>> {
    return recordCourierInvoiceFromEvent(this.deps, context, input.delivery, input.invoiceId);
  }
}
