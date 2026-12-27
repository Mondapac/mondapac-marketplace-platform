import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  platformBalance,
  type PlatformBalanceFailure,
  type PlatformBalanceView,
} from '../platform-balance-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.platform-balance`: what the platform has at Stripe in the Market's currency. Rule
 * `system`: only the payout jobs ask. One call to Stripe; nothing is stored or logged.
 */
export class PlatformBalanceQuery extends UseCase<
  void,
  PlatformBalanceView,
  PlatformBalanceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.platform-balance',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return platformBalance(this.deps, context);
  }
}
