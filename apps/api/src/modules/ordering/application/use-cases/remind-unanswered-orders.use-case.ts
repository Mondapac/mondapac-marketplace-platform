import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  remindUnansweredSellerOrders,
  type AcceptanceReminders,
} from '../acceptance-reminder-flow';
import type { OrderingDependencies } from '../checkout-flow';

export type { AcceptanceReminders } from '../acceptance-reminder-flow';

/**
 * Writes the one acceptance reminder of every paid seller order still waiting for its seller whose
 * deadline is close (seller accept flow, acceptance reminder). Rule `system`: only the worker's
 * job `ordering.remind-unanswered-orders` calls it.
 */
export class RemindUnansweredOrders extends UseCase<
  Record<string, never>,
  AcceptanceReminders,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.remind-unanswered-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return remindUnansweredSellerOrders(this.deps, context);
  }
}
