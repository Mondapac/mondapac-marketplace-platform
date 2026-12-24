import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../contracts/permissions';
import {
  viewCourierInvoice,
  type CourierInvoiceDetail,
  type InvoiceListFailure,
} from '../courier-invoice-list-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/** `shipping.view-courier-invoice`: the header of the check page of one invoice. Rule `permissions [shipping.courier-invoice.view]`. */
export class ViewCourierInvoice extends UseCase<unknown, CourierInvoiceDetail, InvoiceListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-courier-invoice',
    rule: { kind: 'permissions', allOf: [SHIPPING_COURIER_INVOICE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoiceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<CourierInvoiceDetail, InvoiceListFailure>> {
    return viewCourierInvoice(this.deps, context, input);
  }
}

export type { CourierInvoiceDetail } from '../courier-invoice-list-flow';
