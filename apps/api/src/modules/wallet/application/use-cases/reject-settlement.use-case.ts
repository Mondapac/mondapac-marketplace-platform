import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_APPROVE } from '../../contracts/permissions';
import {
  rejectSettlement,
  type CreditSettlementView,
  type SettleCreditDependencies,
  type SettleCreditFailure,
} from '../settle-credit-flow';

type Input = { readonly settlementId: unknown; readonly reasonCode: unknown };

/**
 * `wallet.reject-settlement`: a second, different admin rejects a pending settlement of a customer's credit
 * with a closed reason (step-up `wallet.credit.settle` for this request); the credit stays.
 */
export class RejectSettlement extends UseCase<Input, CreditSettlementView, SettleCreditFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.reject-settlement',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return rejectSettlement(this.deps, context, input);
  }
}
