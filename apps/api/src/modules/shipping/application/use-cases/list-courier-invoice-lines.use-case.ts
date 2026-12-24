import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../contracts/permissions';
import {
  listCourierInvoiceLines,
  type CourierInvoiceLinePage,
  type InvoiceListFailure,
  type InvoiceQuery,
} from '../courier-invoice-list-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/** `shipping.list-courier-invoice-lines`: one page of the lines of an invoice. Rule `permissions [shipping.courier-invoice.view]`. */
export class ListCourierInvoiceLines extends UseCase<
  { readonly invoiceId: unknown; readonly query: InvoiceQuery },
  CourierInvoiceLinePage,
  InvoiceListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.list-courier-invoice-lines',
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
    input: { readonly invoiceId: unknown; readonly query: InvoiceQuery },
  ): Promise<Result<CourierInvoiceLinePage, InvoiceListFailure>> {
    return listCourierInvoiceLines(this.deps, context, input);
  }
}
