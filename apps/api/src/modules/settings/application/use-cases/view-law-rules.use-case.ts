import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_LAW_RULES_VIEW } from '../../contracts/permissions';
import type { SettingsFailure } from '../settings-flow';
import { viewLawRules, type LawRuleDependencies, type LawRulesView } from '../law-rules';

export type { LawRulesView };
export type { LawRuleProposalView, LawRuleVersionView } from '../law-rules';

/** `settings.view-law-rules`: the law and tax rules of the Market with every change of them (ADR-0076). */
export class ViewLawRules extends UseCase<Record<string, never>, LawRulesView, SettingsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-law-rules',
    rule: { kind: 'permissions', allOf: [SETTINGS_LAW_RULES_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LawRuleDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<LawRulesView, SettingsFailure>> {
    return viewLawRules(this.deps, context);
  }
}
