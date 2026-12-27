import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { customerAccountId } from '../customer-caller';
import type { InvoiceView } from '../../domain/invoice-view';
import { ownInvoices, type InvoiceReadFailure } from '../invoice-read-flow';
import type { InvoicingDependencies } from '../invoicing-flow';

/** The invoices of one of the signed-in customer's own orders, one per shop (tax 3.1). */
export class ViewOrderInvoices extends UseCase<
  { readonly orderId: unknown },
  readonly InvoiceView[],
  InvoiceReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.view-order-invoices',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: { readonly orderId: unknown }) {
    const accountId = customerAccountId(context);
    if (accountId === null) return err({ code: 'access.denied' } as const);
    return ownInvoices(this.deps, context, accountId, input);
  }
}
