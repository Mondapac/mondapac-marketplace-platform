import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import {
  listTranslationGroups,
  type TranslationGroupListInput,
  type TranslationGroupPage,
} from '../translation-list-flow';
import type { TranslationsDependencies } from '../translations-dependencies';
import type { TranslationsFailure } from '../translations-flow';

/** `languages.list-translation-groups`: The Translations super list: rows of keys that share an English text and a translation, with views, filters, sort and paging. Rule `permissions [languages.translation.edit]`. */
export class ListTranslationGroups extends UseCase<
  TranslationGroupListInput,
  TranslationGroupPage,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translation-groups',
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
  ): Promise<Result<TranslationGroupPage, TranslationsFailure>> {
    return listTranslationGroups(this.deps, context, input);
  }
}
