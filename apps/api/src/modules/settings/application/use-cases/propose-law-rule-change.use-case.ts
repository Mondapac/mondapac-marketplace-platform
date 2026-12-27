import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  proposeLawRuleChange,
  type LawRuleDependencies,
  type LawRuleFailure,
  type LawRuleProposeInput,
  type LawRuleProposalRef,
} from '../law-rules';

/** `settings.propose-law-rule-change`: stores a change of a rule, its cancellation or the end of a hold for another admin, while a second one is required; refused in acting-as. */
export class ProposeLawRuleChange extends UseCase<
  LawRuleProposeInput,
  LawRuleProposalRef,
  LawRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.propose-law-rule-change',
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
    input: LawRuleProposeInput,
  ): Promise<Result<LawRuleProposalRef, LawRuleFailure>> {
    return proposeLawRuleChange(this.deps, context, input ?? {});
  }
}
