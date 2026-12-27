import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_SETTLE } from '../../contracts/permissions';
import {
  settleCredit,
  type CreditSettlementView,
  type SettleCreditDependencies,
  type SettleCreditFailure,
  type SettleCreditInput,
} from '../settle-credit-flow';

export type { CreditSettlementView };

/**
 * `wallet.settle-credit`: Settles all the store credit a customer has left, with the customer's
 * agreement, so that their account can be deleted (admin; protected key; step-up
 * `wallet.credit.settle`). Final. Refused in acting-as; audited; idempotent by key.
 */
export class SettleCredit extends UseCase<
  SettleCreditInput,
  CreditSettlementView,
  SettleCreditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.settle-credit',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_SETTLE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SettleCreditInput) {
    return settleCredit(this.deps, context, input);
  }
}
