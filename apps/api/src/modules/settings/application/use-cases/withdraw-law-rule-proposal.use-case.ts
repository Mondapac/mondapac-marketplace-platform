import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  withdrawLawRuleProposal,
  type LawRuleDependencies,
  type LawRuleFailure,
  type LawRuleProposalInput,
  type LawRuleProposalRef,
} from '../law-rules';

/** `settings.withdraw-law-rule-proposal`: ends a proposal: the rule stays as it is; refused in acting-as. */
export class WithdrawLawRuleProposal extends UseCase<
  LawRuleProposalInput,
  LawRuleProposalRef,
  LawRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.withdraw-law-rule-proposal',
    rule: { kind: 'permissions', allOf: [SETTINGS_LAW_RULES_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LawRuleDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: LawRuleProposalInput,
  ): Promise<Result<LawRuleProposalRef, LawRuleFailure>> {
    return withdrawLawRuleProposal(this.deps, context, input ?? {});
  }
}
