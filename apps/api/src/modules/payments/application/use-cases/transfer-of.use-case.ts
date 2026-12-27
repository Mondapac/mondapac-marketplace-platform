import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PaymentsDependencies } from '../payments-dependencies';
import { transferOf, type TransferOfFailure, type TransferOfView } from '../transfer-flow';

/**
 * `payments.transfer-of`: the stored state of one transfer by the id that
 * `payments.transfer-changed.v1` names. Rule `system`. Stored state only, no call to Stripe.
 */
export class TransferOfQuery extends UseCase<string, TransferOfView | null, TransferOfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.transfer-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, transferExecutionId: string) {
    return transferOf(this.deps, context, transferExecutionId);
  }
}
