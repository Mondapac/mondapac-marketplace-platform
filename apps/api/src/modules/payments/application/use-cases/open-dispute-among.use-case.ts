import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { openDisputeAmong, type DisputeOfFailure } from '../dispute-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.open-dispute-among`: whether one of these orders has a dispute or an inquiry that Stripe
 * has not closed (marketing PR 6.3). Rule `system`. A boolean only.
 */
export class OpenDisputeAmong extends UseCase<readonly string[], boolean, DisputeOfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.open-dispute-among',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, orderIds: readonly string[]) {
    return openDisputeAmong(this.deps, context, orderIds);
  }
}
