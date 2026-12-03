import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import { cancelUncollectedPickups, type AcceptanceExpiry } from '../part-cancel-flow';

/**
 * Cancels and refunds every ready pickup seller order its buyer has not collected long after it was
 * ready (seller accept flow, phase 2, part B2; loss on the seller). Rule `system`: only the
 * worker's job `ordering.cancel-uncollected-pickups` calls it.
 */
export class CancelUncollectedPickups extends UseCase<
  Record<string, never>,
  AcceptanceExpiry,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.cancel-uncollected-pickups',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return cancelUncollectedPickups(this.deps, context);
  }
}
