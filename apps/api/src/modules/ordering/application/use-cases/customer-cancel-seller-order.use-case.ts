import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import {
  customerCancelSellerOrder,
  type PartCancelFailure,
  type PartCancelView,
} from '../part-cancel-flow';

/**
 * The signed-in customer cancels one seller's part of their own paid order, free of charge,
 * until that seller marks it ready (seller accept flow, owner decision of 30 Nov 2026; replaces
 * Q12 of 8 Oct and BUG-057): the part is refunded in full at once. From ready on only an admin
 * cancels. Own orders only (`own-resources`: another customer's order is not found). Off while
 * `tax.refundCredit.enabled` is.
 */
export class CustomerCancelSellerOrder extends UseCase<
  { readonly orderId: unknown; readonly sellerOrderId: unknown },
  PartCancelView,
  PartCancelFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.customer-cancel-seller-order',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly orderId: unknown; readonly sellerOrderId: unknown },
  ) {
    return customerCancelSellerOrder(this.deps, context, input);
  }
}
