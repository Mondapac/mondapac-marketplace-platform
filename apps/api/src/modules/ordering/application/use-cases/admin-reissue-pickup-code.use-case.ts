import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_PICKUP_CODE_REISSUE } from '../../contracts/permissions';
import {
  reissuePickupCode,
  type PickupReissueDependencies,
  type PickupReissueFailure,
  type PickupReissueView,
} from '../pickup-reissue-flow';

export type { PickupReissueView };

/**
 * An admin gives the buyer of a ready pickup order a new pickup code (BUG-016; rule `permissions
 * [ordering.order.pickup-code-reissue]`, a protected key) after a fresh two-step code
 * (`ordering.pickup-code.reissue`), spent in the same unit. The code is never returned.
 */
export class AdminReissuePickupCode extends UseCase<
  { readonly orderId: unknown; readonly sellerOrderId: unknown },
  PickupReissueView,
  PickupReissueFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-reissue-pickup-code',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_PICKUP_CODE_REISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PickupReissueDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly orderId: unknown; readonly sellerOrderId: unknown },
  ) {
    return reissuePickupCode(this.deps, context, input);
  }
}
