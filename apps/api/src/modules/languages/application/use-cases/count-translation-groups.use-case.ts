import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import { countTranslationGroups, type TranslationGroupListInput } from '../translation-list-flow';
import type { TranslationView } from '../../domain/translation-list';
import type { TranslationsDependencies } from '../translations-dependencies';
import type { TranslationsFailure } from '../translations-flow';

/** `languages.count-translation-groups`: The counts of the list views for the filters on show. Rule `permissions [languages.translation.edit]`. */
export class CountTranslationGroups extends UseCase<
  TranslationGroupListInput,
  { readonly counts: Readonly<Record<TranslationView, number>> },
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.count-translation-groups',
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
    input: TranslationGroupListInput,
  ): Promise<
    Result<{ readonly counts: Readonly<Record<TranslationView, number>> }, TranslationsFailure>
  > {
    return countTranslationGroups(this.deps, context, input);
  }
}
