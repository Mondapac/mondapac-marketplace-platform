import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { InvoiceView } from '../../domain/invoice-view';
import { anyInvoices, type InvoiceReadFailure } from '../invoice-read-flow';
import type { InvoicingDependencies } from '../invoicing-flow';

/** The invoices of any order of the Market, for an admin (`permissions [ordering.order.view]`). */
export class AdminViewOrderInvoices extends UseCase<
  { readonly orderId: unknown },
  readonly InvoiceView[],
  InvoiceReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-view-order-invoices',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly orderId: unknown }) {
    return anyInvoices(this.deps, context, input);
  }
}
