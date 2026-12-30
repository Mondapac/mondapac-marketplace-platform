import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_SETTLE } from '../../contracts/permissions';
import type {
  CreditSettlementView,
  SettleCreditDependencies,
  SettleCreditFailure,
} from '../settle-credit-flow';
import { takeBackCredit, type TakeBackCreditInput } from '../take-back-flow';

/**
 * `wallet.take-back-credit`: takes back what is not spent of a credit that an admin or a promotion gave, or a part
 * of it: at once within the Market's caps, else a pending request for a second admin. Spends the step-up
 * `wallet.credit.settle` for exactly this credit and everything entered.
 */
export class TakeBackCredit extends UseCase<
  TakeBackCreditInput,
  CreditSettlementView,
  SettleCreditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.take-back-credit',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_SETTLE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: TakeBackCreditInput) {
    return takeBackCredit(this.deps, context, input);
  }
}
