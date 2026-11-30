import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import { expireUnansweredSellerOrders, type AcceptanceExpiry } from '../part-cancel-flow';

export type { AcceptanceExpiry } from '../part-cancel-flow';

/**
 * Cancels and refunds every paid seller order whose seller did not answer by its acceptance
 * deadline (seller accept flow, phase 2). Rule `system`: only the worker's job
 * `ordering.expire-unanswered-orders` calls it.
 */
export class ExpireUnansweredOrders extends UseCase<
  Record<string, never>,
  AcceptanceExpiry,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.expire-unanswered-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return expireUnansweredSellerOrders(this.deps, context);
  }
}
