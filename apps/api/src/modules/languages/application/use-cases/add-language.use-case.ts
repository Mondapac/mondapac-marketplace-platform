import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguageChangeView } from '../languages-flow';
import type { LanguagesDependencies } from '../languages-dependencies';
import { addLanguage, type LanguagesFailure } from '../languages-flow';

/** `languages.add-language`: an admin adds a language of the supported-language registry to the Market as a Draft (ADR-0057 decision 7). Not the default language, not one already added (`languages.conflict`). Refused in acting-as; history, audit and `languages.language-added.v1` in one unit. Rule `permissions [languages.language.manage]` (protected). */
export class AddLanguage extends UseCase<
  { readonly language?: unknown },
  LanguageChangeView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.add-language',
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
    input: { readonly language?: unknown },
  ): Promise<Result<LanguageChangeView, LanguagesFailure>> {
    return addLanguage(this.deps, context, input ?? {});
  }
}
