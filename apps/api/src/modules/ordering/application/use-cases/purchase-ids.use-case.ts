import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  PurchaseIds,
  PurchaseIdsFailure,
  PurchaseIdsRequest,
} from '../../contracts/ordering-purchases.facade';
import { pageOfIds, type PurchaseIdsDependencies } from '../purchase-ids-flow';

/**
 * `ordering.purchase-ids`: the paid orders placed in a window, for the points program's sweep, which
 * finds an order whose event was lost (marketing PR 6.1). Rule `system`. Ids only.
 */
export class PurchaseIdsQuery extends UseCase<
  PurchaseIdsRequest,
  PurchaseIds<'Order'>,
  PurchaseIdsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.purchase-ids',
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
      this.deps.purchases.paidOrders(market, request),
    );
  }
}
