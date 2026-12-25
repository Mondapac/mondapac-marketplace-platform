import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PaymentFailure } from '../../contracts';
import type { OrderingDependencies } from '../checkout-flow';
import { confirmCreditOrder, type ConfirmOutcome } from '../payment-flow';

/**
 * Confirms an order store credit pays in full, from the subscription `ordering.confirm-credit-order`
 * on `ordering.order-covered-by-credit.v1` (marketing 3.1c). Rule `system`.
 */
export class ConfirmCreditOrder extends UseCase<
  { readonly orderId: string; readonly attempt: number },
  ConfirmOutcome,
  PaymentFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.confirm-credit-order',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly orderId: string; readonly attempt: number },
  ) {
    return confirmCreditOrder(this.deps, context, input);
  }
}
