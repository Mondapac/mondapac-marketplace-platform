import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import {
  readCourierInvoiceFile,
  type CourierInvoiceFileView,
  type ReadCourierInvoiceFileFailure,
  type ReadCourierInvoiceFileInput,
} from '../courier-invoice-file-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.read-courier-invoice-file`: the columns of a fleet's invoice file, for the mapping step.
 * Rule `permissions [shipping.courier-invoice.view, shipping.courier-invoice.manage]`: only who may
 * add an invoice may have its file read.
 */
export class ReadCourierInvoiceFile extends UseCase<
  ReadCourierInvoiceFileInput,
  CourierInvoiceFileView,
  ReadCourierInvoiceFileFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.read-courier-invoice-file',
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
    input: ReadCourierInvoiceFileInput,
  ): Promise<Result<CourierInvoiceFileView, ReadCourierInvoiceFileFailure>> {
    return readCourierInvoiceFile(this.deps, context, input);
  }
}
