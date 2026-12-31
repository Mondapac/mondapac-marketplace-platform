import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnconfirmedPayment } from '../../contracts/ordering.facade';
import type { OrderingDependencies } from '../checkout-flow';
import { claimUnconfirmedPayments } from '../finish-credit-orders';

/**
 * Hands out the orders whose card payment no event told us about. Rule `system`: only payments' job
 * `payments.reconcile-card-payments` asks, through the facade.
 */
export class ClaimUnconfirmedPayments extends UseCase<
  Record<string, never>,
  readonly UnconfirmedPayment[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.claim-unconfirmed-payments',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return claimUnconfirmedPayments(this.deps, context);
  }
}
