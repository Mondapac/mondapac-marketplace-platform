import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  listTranslations,
  type ListTranslationsInput,
  type TranslationListView,
  type TranslationsFailure,
} from '../translations-flow';

export type {
  ListTranslationsInput,
  TranslationListView,
  TranslationRowView,
} from '../translations-flow';

/** `languages.list-translations`: the keys of one language with their English, translation and status, filtered (status, area, search, my edits), sorted and paged, with the per-status counts of the tabs. Rule `permissions [languages.translation.edit]`. */
export class ListTranslations extends UseCase<
  ListTranslationsInput,
  TranslationListView,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translations',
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
    input: ListTranslationsInput,
  ): Promise<Result<TranslationListView, TranslationsFailure>> {
    return listTranslations(this.deps, context, input ?? {});
  }
}
