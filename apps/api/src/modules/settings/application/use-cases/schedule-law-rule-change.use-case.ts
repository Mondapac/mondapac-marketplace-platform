import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  scheduleLawRuleChange,
  type LawRuleDependencies,
  type LawRuleFailure,
  type LawRuleRef,
  type LawRuleScheduleInput,
} from '../law-rules';

/** `settings.schedule-law-rule-change`: schedules a change of a rule with a reason and the two-step code given for exactly it (`settings.law-rule.schedule`); refused in acting-as. */
export class ScheduleLawRuleChange extends UseCase<
  LawRuleScheduleInput,
  LawRuleRef,
  LawRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.schedule-law-rule-change',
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
    input: LawRuleScheduleInput,
  ): Promise<Result<LawRuleRef, LawRuleFailure>> {
    return scheduleLawRuleChange(this.deps, context, input ?? {});
  }
}
