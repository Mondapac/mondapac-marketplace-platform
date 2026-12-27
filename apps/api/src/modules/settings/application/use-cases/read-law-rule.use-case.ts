import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LawRule } from '../../domain/law-rules';
import { readLawRule, type LawRuleInForce, type ReadLawRuleDependencies } from '../law-rules';

type Failure = { readonly code: 'access.unavailable' };

/**
 * `settings.read-law-rule`: a rule in force for the module that applies it, in a buyer's, a seller's or
 * an admin's request (ADR-0076). Through the facade only; it names no person and no reason.
 */
export class ReadLawRule extends UseCase<LawRule, LawRuleInForce | null, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-law-rule',
    rule: { kind: 'anonymous' },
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
