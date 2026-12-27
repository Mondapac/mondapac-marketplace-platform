import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  approveLawRuleProposal,
  type LawRuleDependencies,
  type LawRuleFailure,
  type LawRuleProposalInput,
  type LawRuleProposalRef,
} from '../law-rules';

/** `settings.approve-law-rule-proposal`: applies what another admin proposed, with the two-step code given for it (`settings.law-rule.approve`); refused in acting-as. */
export class ApproveLawRuleProposal extends UseCase<
  LawRuleProposalInput,
  LawRuleProposalRef,
  LawRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.approve-law-rule-proposal',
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
    return approveLawRuleProposal(this.deps, context, input ?? {});
  }
}
