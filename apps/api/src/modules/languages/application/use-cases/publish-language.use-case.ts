import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguageChangeView } from '../languages-flow';
import type { LanguagesDependencies } from '../languages-dependencies';
import { changeLanguageState, type LanguagesFailure } from '../languages-flow';

export interface PublishLanguageInput {
  readonly language?: unknown;
  readonly expectedVersion?: unknown;
  readonly withoutNativeReview?: unknown;
}

/** `languages.publish-language`: an admin publishes a Draft or Turned off language (ADR-0057 decision 7). The publish gate is asked again on the server before the unit (not green: `languages.gate-not-ready`, nothing spent); without a native review the request says that it goes on (else `languages.native-review-missing`); in the unit the version the admin saw is checked, then a fresh two-step code of the admin is spent (`languages.language.publish`). History, audit and `languages.language-published.v1` in the same unit. Refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class PublishLanguage extends UseCase<
  PublishLanguageInput,
  LanguageChangeView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.publish-language',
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
    input: PublishLanguageInput,
  ): Promise<Result<LanguageChangeView, LanguagesFailure>> {
    return changeLanguageState(this.deps, context, 'publish', input ?? {});
  }
}
