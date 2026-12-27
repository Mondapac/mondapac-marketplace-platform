import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  decideLawRuleHold,
  type LawRuleDependencies,
  type LawRuleHoldInput,
  type LawRuleFailure,
  type LawRuleHoldRef,
} from '../law-rules';

export type { LawRuleHoldRef } from '../law-rules';

/** `settings.decide-law-rule-hold`: stops the clean-up of a retention rule at once, or ends that stop after its notice, with a reason and the two-step code given for exactly that (`settings.law-rule.hold`); refused in acting-as. */
export class DecideLawRuleHold extends UseCase<LawRuleHoldInput, LawRuleHoldRef, LawRuleFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.decide-law-rule-hold',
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
    input: LawRuleHoldInput,
  ): Promise<Result<LawRuleHoldRef, LawRuleFailure>> {
    return decideLawRuleHold(this.deps, context, input ?? {});
  }
}
