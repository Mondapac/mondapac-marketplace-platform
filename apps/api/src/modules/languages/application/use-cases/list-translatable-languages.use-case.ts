import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import { listTranslatableLanguages, type TranslatableLanguageView } from '../translation-list-flow';
import type { TranslationsDependencies } from '../translations-dependencies';
import type { TranslationsFailure } from '../translations-flow';

/** `languages.list-translatable-languages`: the Market's added languages a translator can work on, with their percent done. Rule `permissions [languages.translation.edit]`. */
export class ListTranslatableLanguages extends UseCase<
  Record<string, never>,
  readonly TranslatableLanguageView[],
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translatable-languages',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<readonly TranslatableLanguageView[], TranslationsFailure>> {
    return listTranslatableLanguages(this.deps, context);
  }
}
