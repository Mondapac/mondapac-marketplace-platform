import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import type { CourierInvoiceState } from '../courier-invoice-decision-flow';
import {
  enterCourierInvoiceGst,
  type EnterInvoiceGstFailure,
  type EnterInvoiceGstInput,
} from '../courier-invoice-gst-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.enter-courier-invoice-gst`: the GST total of an invoice whose file did not state it.
 * Rule `permissions [shipping.courier-invoice.view, shipping.courier-invoice.manage]`.
 * A subject-bound step-up is spent in the unit when the invoice is confirmed.
 */
export class EnterCourierInvoiceGst extends UseCase<
  EnterInvoiceGstInput,
  CourierInvoiceState,
  EnterInvoiceGstFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.enter-courier-invoice-gst',
    rule: {
      kind: 'permissions',
      allOf: [SHIPPING_COURIER_INVOICE_VIEW.key, SHIPPING_COURIER_INVOICE_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoiceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: EnterInvoiceGstInput,
  ): Promise<Result<CourierInvoiceState, EnterInvoiceGstFailure>> {
    return enterCourierInvoiceGst(this.deps, context, input);
  }
}
