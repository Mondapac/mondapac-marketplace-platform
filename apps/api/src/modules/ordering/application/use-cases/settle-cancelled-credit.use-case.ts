import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { WalletFailure } from '../../../wallet';
import type { OrderingDependencies } from '../checkout-flow';
import { settleCancelledCredit, type CancelledCreditOutcome } from '../credit-payment-flow';

/**
 * Gives back the store credit of an order cancelled before it was paid, from the subscription
 * `ordering.settle-cancelled-credit` on `ordering.order-cancelled.v1` (marketing 3.1b). Rule `system`.
 */
export class SettleCancelledCredit extends UseCase<
  { readonly orderId: Id<'Order'> },
  CancelledCreditOutcome,
  WalletFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.settle-cancelled-credit',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly orderId: Id<'Order'> }) {
    return settleCancelledCredit(this.deps, context, input.orderId);
  }
}
