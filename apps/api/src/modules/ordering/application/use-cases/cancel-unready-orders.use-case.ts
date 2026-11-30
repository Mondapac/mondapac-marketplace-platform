import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import { cancelOverdueSellerOrders, type AcceptanceExpiry } from '../part-cancel-flow';

/**
 * Cancels and refunds every accepted seller order still not ready long after its ready-by promise
 * (seller accept flow, phase 2; owner decision Q4). Rule `system`: only the worker's job
 * `ordering.cancel-unready-orders` calls it.
 */
export class CancelUnreadyOrders extends UseCase<Record<string, never>, AcceptanceExpiry, never> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.cancel-unready-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return cancelOverdueSellerOrders(this.deps, context);
  }
}
