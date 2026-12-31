import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_SELLER_ORDER_VIEW } from '../../contracts/permissions';
import type { FulfilmentFailure } from '../fulfilment-flow';
import type { InvoiceView } from '../../domain/invoice-view';
import { ownSellerInvoices } from '../invoice-read-flow';
import type { InvoicingDependencies } from '../invoicing-flow';

/** The invoice of one of the shop's own seller orders, without the buyer's name (tax 3.1). */
export class SellerViewOrderInvoices extends UseCase<
  { readonly sellerOrderId: unknown },
  readonly InvoiceView[],
  FulfilmentFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-view-order-invoices',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerOrderId: unknown }) {
    return ownSellerInvoices(this.deps, context, input);
  }
}
