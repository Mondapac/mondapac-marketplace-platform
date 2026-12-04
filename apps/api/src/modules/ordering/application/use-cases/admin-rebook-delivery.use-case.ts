import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_DELIVERY_REBOOK, ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import {
  rebookDelivery,
  type DeliveryRebookDependencies,
  type DeliveryRebookFailure,
  type DeliveryRebookView,
} from '../delivery-rebook-flow';

export type { DeliveryRebookView };

type Input = { readonly orderId: unknown; readonly sellerOrderId: unknown };

/**
 * Books another courier for a part whose delivery failed, was cancelled or found no fleet (rule
 * `permissions [ordering.order.view, ordering.order.delivery-rebook]`, a protected key) after a
 * fresh two-step code (`ordering.delivery.rebook`), spent in the first unit.
 */
export class AdminRebookDelivery extends UseCase<Input, DeliveryRebookView, DeliveryRebookFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-rebook-delivery',
    rule: {
      kind: 'permissions',
      allOf: [ORDERING_ORDER_VIEW.key, ORDERING_ORDER_DELIVERY_REBOOK.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryRebookDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return rebookDelivery(this.deps, context, input);
  }
}
