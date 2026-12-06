import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguageChangeView } from '../languages-flow';
import type { LanguagesDependencies } from '../languages-dependencies';
import { changeLanguageState, type LanguagesFailure } from '../languages-flow';

/** `languages.turn-off-language`: an admin turns a published language off with a mandatory reason and no two-step code (owner decision Q3, 5 Dec 2026: the safe direction). Its buyers see the default language; the reason is on the history row; `languages.language-turned-off.v1` alerts the other admins who manage languages. Refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class TurnOffLanguage extends UseCase<
  { readonly language?: unknown; readonly expectedVersion?: unknown; readonly reason?: unknown },
  LanguageChangeView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.turn-off-language',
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
    input: {
      readonly language?: unknown;
      readonly expectedVersion?: unknown;
      readonly reason?: unknown;
    },
  ): Promise<Result<LanguageChangeView, LanguagesFailure>> {
    return changeLanguageState(this.deps, context, 'turn-off', input ?? {});
  }
}
