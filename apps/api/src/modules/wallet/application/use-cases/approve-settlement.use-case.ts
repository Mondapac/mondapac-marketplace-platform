import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_APPROVE } from '../../contracts/permissions';
import {
  approveSettlement,
  type CreditSettlementView,
  type SettleCreditDependencies,
  type SettleCreditFailure,
} from '../settle-credit-flow';

type Input = { readonly settlementId: unknown; readonly kind?: unknown };

/**
 * `wallet.approve-settlement`: a second, different admin approves a pending settlement or take-back of a customer's credit
 * (maker-checker; step-up `wallet.credit.settle` for this request); it is carried out in the same
 * unit, every check made again.
 */
export class ApproveSettlement extends UseCase<Input, CreditSettlementView, SettleCreditFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.approve-settlement',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return approveSettlement(this.deps, context, input);
  }
}
