import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../contracts/permissions';
import {
  exportCourierInvoiceLines,
  type InvoiceExportFailure,
  type InvoiceQuery,
} from '../courier-invoice-list-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/** `shipping.export-courier-invoice-lines`: the lines of an invoice as a CSV or XLSX file. Rule `permissions [shipping.courier-invoice.view]`. */
export class ExportCourierInvoiceLines extends UseCase<
  { readonly invoiceId: unknown; readonly query: InvoiceQuery },
  ExportFile,
  InvoiceExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.export-courier-invoice-lines',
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
  ): Promise<Result<ExportFile, InvoiceExportFailure>> {
    return exportCourierInvoiceLines(this.deps, context, input);
  }
}

export { INVOICE_LINE_EXPORT_COLUMNS } from '../courier-invoice-list-flow';
