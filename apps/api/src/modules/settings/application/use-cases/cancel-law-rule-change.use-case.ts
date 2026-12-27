import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  cancelLawRuleChange,
  type LawRuleDependencies,
  type LawRuleCancelInput,
  type LawRuleFailure,
  type LawRuleRef,
} from '../law-rules';

/** `settings.cancel-law-rule-change`: cancels a change of a rule before its start with a reason and the two-step code given for it (`settings.law-rule.cancel`); refused in acting-as. */
export class CancelLawRuleChange extends UseCase<LawRuleCancelInput, LawRuleRef, LawRuleFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.cancel-law-rule-change',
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
    input: LawRuleCancelInput,
  ): Promise<Result<LawRuleRef, LawRuleFailure>> {
    return cancelLawRuleChange(this.deps, context, input ?? {});
  }
}
