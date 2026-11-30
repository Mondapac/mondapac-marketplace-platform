import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_SELLER_ORDER_MARK_UNAVAILABLE } from '../../contracts/permissions';
import type { OrderingDependencies } from '../checkout-flow';
import {
  sellerRejectOrder,
  type PartCancelFailure,
  type PartCancelView,
} from '../part-cancel-flow';

export type { PartCancelFailure, PartCancelView } from '../part-cancel-flow';

/**
 * The seller rejects one of its own paid seller orders before accepting it (seller accept flow,
 * owner decisions of 30 Nov 2026), with a reason from a fixed list: the part is cancelled and
 * refunded in full at once, the loss on the seller. It moves money, so it needs the protected key
 * that refunds unavailable units: rule `permissions [ordering.seller-order.mark-unavailable]`. A
 * seller that is not approved is refused; no Login-as-Seller session. Off while
 * `tax.refundCredit.enabled` is.
 */
export class SellerRejectOrder extends UseCase<
  { readonly sellerOrderId: unknown; readonly reason: unknown },
  PartCancelView,
  PartCancelFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-reject-order',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_MARK_UNAVAILABLE.key] },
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
    input: { readonly sellerOrderId: unknown; readonly reason: unknown },
  ) {
    return sellerRejectOrder(this.deps, context, input);
  }
}
