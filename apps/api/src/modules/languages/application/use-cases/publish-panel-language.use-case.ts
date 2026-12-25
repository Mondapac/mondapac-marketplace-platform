import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguagesFailure } from '../languages-flow';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { changePanelLanguageState, type PanelLanguageView } from '../panel-languages-flow';

export type { PanelLanguageView } from '../panel-languages-flow';

/** `languages.publish-panel-language`: an admin publishes a language on one panel. The panel's gate is asked again on the server before the unit (not green: `languages.gate-not-ready`, nothing spent); in the unit a fresh two-step code of the admin is spent (`languages.language.publish`). History, audit and `languages.panel-language-published.v1` in the same unit. Refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class PublishPanelLanguage extends UseCase<
  {
    readonly language?: unknown;
    readonly surface?: unknown;
    readonly expectedVersion?: unknown;
  },
  PanelLanguageView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.publish-panel-language',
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
    },
  ): Promise<Result<PanelLanguageView, LanguagesFailure>> {
    return changePanelLanguageState(this.deps, context, 'publish', input ?? {});
  }
}
