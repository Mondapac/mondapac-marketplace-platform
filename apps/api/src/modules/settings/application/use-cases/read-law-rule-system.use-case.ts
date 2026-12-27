import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LawRule } from '../../domain/law-rules';
import { readLawRule, type LawRuleInForce, type ReadLawRuleDependencies } from '../law-rules';

type Failure = { readonly code: 'access.unavailable' };

/** `settings.read-law-rule-system`: `ReadLawRule` for the system actor of a job or an event handler. */
export class ReadLawRuleSystem extends UseCase<LawRule, LawRuleInForce | null, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-law-rule-system',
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
    rule: LawRule,
  ): Promise<Result<LawRuleInForce | null, Failure>> {
    return readLawRule(this.deps, context, rule);
  }
}
