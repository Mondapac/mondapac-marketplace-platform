import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  PurchaseIds,
  PurchaseIdsFailure,
  PurchaseIdsRequest,
} from '../../contracts/ordering-purchases.facade';
import { pageOfIds, type PurchaseIdsDependencies } from '../purchase-ids-flow';

/**
 * `ordering.refunded-seller-order-ids`: the seller orders refunded in a window, for the same sweep.
 * Rule `system`. Ids only.
 */
export class RefundedSellerOrderIdsQuery extends UseCase<
  PurchaseIdsRequest,
  PurchaseIds<'SellerOrder'>,
  PurchaseIdsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.refunded-seller-order-ids',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchaseIdsDependencies,
  ) {
    super(gate);
  }

  protected handle({ market }: CallContext, request: PurchaseIdsRequest) {
    return pageOfIds(this.deps, market, request, () =>
      this.deps.purchases.refundedSellerOrders(market, request),
    );
  }
}
