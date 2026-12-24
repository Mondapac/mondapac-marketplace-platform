import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../contracts/permissions';
import {
  exportCourierInvoices,
  type InvoiceExportFailure,
  type InvoiceQuery,
} from '../courier-invoice-list-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/** `shipping.export-courier-invoices`: the Invoices tab as a CSV or XLSX file. Rule `permissions [shipping.courier-invoice.view]`. */
export class ExportCourierInvoices extends UseCase<InvoiceQuery, ExportFile, InvoiceExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.export-courier-invoices',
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
  ): Promise<Result<ExportFile, InvoiceExportFailure>> {
    return exportCourierInvoices(this.deps, context, input);
  }
}

export { INVOICE_EXPORT_COLUMNS } from '../courier-invoice-list-flow';
