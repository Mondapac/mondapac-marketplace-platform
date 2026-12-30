import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { LawRule } from '../../domain/law-rules';
import { readLawRuleTimeline, type LawRuleFrom, type ReadLawRuleDependencies } from '../law-rules';

/**
 * `settings.read-law-rule-timeline`: what a law and tax rule said since the beginning (ADR-0076 4.4),
 * for a module that reports past days to an admin. It names no person, no reason and no change to come.
 */
export class ReadLawRuleTimeline extends UseCase<LawRule, readonly LawRuleFrom[], AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-law-rule-timeline',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadLawRuleDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    rule: LawRule,
  ): Promise<Result<readonly LawRuleFrom[], AccessDenied>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    return readLawRuleTimeline(this.deps, context, rule);
  }
}
