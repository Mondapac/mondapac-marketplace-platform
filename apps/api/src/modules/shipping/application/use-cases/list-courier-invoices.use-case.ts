import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../contracts/permissions';
import {
  listCourierInvoices,
  type CourierInvoicePage,
  type InvoiceListFailure,
  type InvoiceQuery,
} from '../courier-invoice-list-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/** `shipping.list-courier-invoices`: one page of the Invoices tab. Rule `permissions [shipping.courier-invoice.view]`. */
export class ListCourierInvoices extends UseCase<
  InvoiceQuery,
  CourierInvoicePage,
  InvoiceListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.list-courier-invoices',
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
    input: InvoiceQuery,
  ): Promise<Result<CourierInvoicePage, InvoiceListFailure>> {
    return listCourierInvoices(this.deps, context, input);
  }
}
