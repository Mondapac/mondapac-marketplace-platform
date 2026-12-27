import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RetentionRule } from '../../../../platform/retention/retention-periods';
import {
  readRetentionRule,
  type ReadLawRuleDependencies,
  type RetentionRuleNow,
} from '../law-rules';

type Failure = { readonly code: 'access.unavailable' };

/** `settings.read-retention-rule`: what a clean-up job deletes by, its legal hold taken into account. */
export class ReadRetentionRule extends UseCase<RetentionRule, RetentionRuleNow, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-retention-rule',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadLawRuleDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    rule: RetentionRule,
  ): Promise<Result<RetentionRuleNow, Failure>> {
    return readRetentionRule(this.deps, context, rule);
  }
}
