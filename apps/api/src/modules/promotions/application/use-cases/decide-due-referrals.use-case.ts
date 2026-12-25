import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CreditFlowFailure } from '../credit-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { decideDueReferrals, type DecideDueReport } from '../referral-due-flow';

/**
 * `promotions.decide-due-referrals`: the worker decides the friend referrals whose order can no
 * longer be returned. Rule `system` (the Market's system actor). Each on its own: one that cannot be
 * decided now is looked at again later.
 */
export class DecideDueReferrals extends UseCase<void, DecideDueReport, CreditFlowFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.decide-due-referrals',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<DecideDueReport, CreditFlowFailure>> {
    return decideDueReferrals(this.deps, context);
  }
}
