import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import { finishCreditOrders, type CreditOrdersFinished } from '../finish-credit-orders';

/**
 * Finishes the orders with store credit whose payment stopped half way (marketing 3.1b). Rule
 * `system`: only the worker's job `ordering.finish-credit-orders` calls it.
 */
export class FinishCreditOrders extends UseCase<
  Record<string, never>,
  CreditOrdersFinished,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.finish-credit-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return finishCreditOrders(this.deps, context);
  }
}
