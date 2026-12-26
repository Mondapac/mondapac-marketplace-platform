import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_MANAGE } from '../../contracts/permissions';
import {
  previewLawRuleChange,
  type LawRuleDependencies,
  type LawRuleChangeInput,
  type LawRuleChangePreview,
  type LawRuleFailure,
} from '../law-rules';

export type { LawRuleChangePreview };

/** `settings.preview-law-rule-change`: what a change of a rule would do, the first day it may start on and what its two-step code is given for. Stores nothing. */
export class PreviewLawRuleChange extends UseCase<
  LawRuleChangeInput,
  LawRuleChangePreview,
  LawRuleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.preview-law-rule-change',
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
    input: LawRuleChangeInput,
  ): Promise<Result<LawRuleChangePreview, LawRuleFailure>> {
    return previewLawRuleChange(this.deps, context, input ?? {});
  }
}
