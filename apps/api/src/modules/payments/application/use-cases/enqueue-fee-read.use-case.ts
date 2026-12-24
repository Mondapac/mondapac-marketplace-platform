import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { enqueueOrderFee, type EnqueueFeeReadFailure } from '../fee-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.enqueue-fee-read`: queues the read of a paid order's processing fee (net revenue PR
 * 1.3). Rule `system`: only the subscription to `ordering.order-paid.v1` calls it.
 */
export class EnqueueFeeRead extends UseCase<string, void, EnqueueFeeReadFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.enqueue-fee-read',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, orderId: string) {
    return enqueueOrderFee(this.deps, context, orderId);
  }
}
