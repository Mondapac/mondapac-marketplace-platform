import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguageChangeView } from '../languages-flow';
import type { LanguagesDependencies } from '../languages-dependencies';
import { changeLanguageState, type LanguagesFailure } from '../languages-flow';

/** `languages.remove-language`: an admin removes a Draft that was never published (ADR-0057 decision 5); its history stays and it may be added again later. A language once published is only turned off. Refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class RemoveLanguage extends UseCase<
  { readonly language?: unknown; readonly expectedVersion?: unknown },
  LanguageChangeView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.remove-language',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly expectedVersion?: unknown },
  ): Promise<Result<LanguageChangeView, LanguagesFailure>> {
    return changeLanguageState(this.deps, context, 'remove', input ?? {});
  }
}
