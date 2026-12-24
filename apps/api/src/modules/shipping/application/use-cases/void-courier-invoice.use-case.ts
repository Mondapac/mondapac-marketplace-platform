import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import {
  voidCourierInvoice,
  type CourierInvoiceState,
  type VoidInvoiceFailure,
} from '../courier-invoice-decision-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.void-courier-invoice`: an invoice counts for nothing any more; its rows stay.
 * Rule `permissions [shipping.courier-invoice.view,
 * shipping.courier-invoice.manage]`.
 * A step-up is spent in the unit when the invoice was confirmed.
 */
export class VoidCourierInvoice extends UseCase<
  { readonly invoiceId: unknown; readonly version?: unknown; readonly reason?: unknown },
  CourierInvoiceState,
  VoidInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.void-courier-invoice',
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
    input: { readonly invoiceId: unknown; readonly version?: unknown; readonly reason?: unknown },
  ): Promise<Result<CourierInvoiceState, VoidInvoiceFailure>> {
    return voidCourierInvoice(this.deps, context, input);
  }
}
