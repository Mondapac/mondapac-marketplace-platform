import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import {
  addCourierInvoice,
  type AddCourierInvoiceFailure,
  type AddCourierInvoiceInput,
  type AddedCourierInvoice,
} from '../courier-invoice-create-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.add-courier-invoice`: stores a fleet's invoice with every line checked against the
 * platform's own bookings. Rule `permissions [shipping.courier-invoice.view,
 * shipping.courier-invoice.manage]`. It pays nothing.
 */
export class AddCourierInvoice extends UseCase<
  AddCourierInvoiceInput,
  AddedCourierInvoice,
  AddCourierInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.add-courier-invoice',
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
    input: AddCourierInvoiceInput,
  ): Promise<Result<AddedCourierInvoice, AddCourierInvoiceFailure>> {
    return addCourierInvoice(this.deps, context, input);
  }
}
