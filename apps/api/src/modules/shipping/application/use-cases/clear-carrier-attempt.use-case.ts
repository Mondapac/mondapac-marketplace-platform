import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ClearCarrierAttemptFailure } from '../../contracts/shipping.facade';
import { clearCarrierAttempt } from '../carrier-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * The key `ordering` owns for "Mark as checked", named here by its string because shipping may not
 * import `ordering`. A contract test pins the literal to ordering's declaration.
 */
export const ORDERING_DELIVERY_CHECK_KEY = 'ordering.order.delivery-check' as PermissionKey;

/**
 * `shipping.clear-carrier-attempt`: an admin found that the courier which went quiet holds nothing.
 * Rule `permissions [ordering.order.delivery-check]` under the admin's own context, through the
 * facade from ordering's "Mark as checked". Not exposed over HTTP.
 */
export class ClearCarrierAttempt extends UseCase<
  { readonly sellerOrderId: unknown; readonly asked: unknown },
  'cleared',
  ClearCarrierAttemptFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.clear-carrier-attempt',
    rule: { kind: 'permissions', allOf: [ORDERING_DELIVERY_CHECK_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly sellerOrderId: unknown; readonly asked: unknown },
  ) {
    return clearCarrierAttempt(this.deps, context, input);
  }
}
