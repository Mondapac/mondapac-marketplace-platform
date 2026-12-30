import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_DELIVERY_CHECK, ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import {
  markDeliveryFlagChecked,
  type DeliveryCheckDependencies,
  type DeliveryCheckFailure,
  type DeliveryCheckView,
} from '../delivery-check-flow';

export type { DeliveryCheckView };

type Input = {
  readonly orderId: unknown;
  readonly sellerOrderId: unknown;
  readonly reason: unknown;
  readonly attempt?: unknown;
};

/**
 * Clears a delivery flag the system could not settle, with a reason (rule `permissions
 * [ordering.order.view, ordering.order.delivery-check]`). Books and cancels nothing.
 */
export class AdminMarkDeliveryChecked extends UseCase<
  Input,
  DeliveryCheckView,
  DeliveryCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-mark-delivery-checked',
    rule: {
      kind: 'permissions',
      allOf: [ORDERING_ORDER_VIEW.key, ORDERING_ORDER_DELIVERY_CHECK.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return markDeliveryFlagChecked(this.deps, context, input);
  }
}
