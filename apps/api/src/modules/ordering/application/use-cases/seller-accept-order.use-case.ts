import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_SELLER_ORDER_MARK_READY } from '../../contracts/permissions';
import type { OrderingDependencies } from '../checkout-flow';
import { acceptSellerOrderAsSeller, type FulfilmentFailure } from '../fulfilment-flow';
import type { LabelledSellerOrderShipView } from '../../domain/order-views';

/**
 * The seller accepts one of its paid seller orders (seller accept flow). Accepting is the first
 * step of preparing the order, so it needs the key that prepares it, `mark-ready`: whoever may say
 * an order is ready may say the shop will prepare it. No money moves. Idempotent. The seller comes
 * from the session and the order must be its own.
 */
export class SellerAcceptOrder extends UseCase<
  { readonly sellerOrderId: unknown },
  LabelledSellerOrderShipView,
  FulfilmentFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-accept-order',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_MARK_READY.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerOrderId: unknown }) {
    return acceptSellerOrderAsSeller(this.deps, context, input);
  }
}
