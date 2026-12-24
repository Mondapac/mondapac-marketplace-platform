import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import {
  confirmCourierInvoice,
  type ConfirmInvoiceFailure,
  type CourierInvoiceState,
} from '../courier-invoice-decision-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.confirm-courier-invoice`: the accepted charges of an invoice become the confirmed cost of
 * its deliveries. Rule `permissions [shipping.courier-invoice.view,
 * shipping.courier-invoice.manage]`.
 * A step-up is spent in the unit. It pays nothing.
 */
export class ConfirmCourierInvoice extends UseCase<
  { readonly invoiceId: unknown; readonly version?: unknown },
  CourierInvoiceState,
  ConfirmInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.confirm-courier-invoice',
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
    input: { readonly invoiceId: unknown; readonly version?: unknown },
  ): Promise<Result<CourierInvoiceState, ConfirmInvoiceFailure>> {
    return confirmCourierInvoice(this.deps, context, input);
  }
}
