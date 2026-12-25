import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguagesFailure } from '../languages-flow';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { changePanelLanguageState, type PanelLanguageView } from '../panel-languages-flow';

/** `languages.turn-off-panel-language`: an admin turns a language off on one panel with a mandatory reason and no two-step code. Its users read English and keep their choice for the day it returns; the reason is on the history row. Refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class TurnOffPanelLanguage extends UseCase<
  {
    readonly language?: unknown;
    readonly surface?: unknown;
    readonly expectedVersion?: unknown;
    readonly reason?: unknown;
  },
  PanelLanguageView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.turn-off-panel-language',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: {
      readonly language?: unknown;
      readonly surface?: unknown;
      readonly expectedVersion?: unknown;
      readonly reason?: unknown;
    },
  ): Promise<Result<PanelLanguageView, LanguagesFailure>> {
    return changePanelLanguageState(this.deps, context, 'turn-off', input ?? {});
  }
}
