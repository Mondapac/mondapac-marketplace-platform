import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CreditFlowFailure, CreditFlowOutput } from '../credit-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { checkHeldReferral, type ReferralCheckInput } from '../referral-check-flow';

/**
 * `promotions.check-held-referral`: the handler of `promotions.referral-check-requested.v1` (rule
 * `system`). Looks at a held referral again and pays it when an admin released it and nothing stands
 * against it.
 */
export class CheckHeldReferral extends UseCase<
  ReferralCheckInput,
  CreditFlowOutput,
  CreditFlowFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.check-held-referral',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReferralCheckInput,
  ): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
    return checkHeldReferral(this.deps, context, input);
  }
}
