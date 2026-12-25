import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import { listTranslationFileParts, type TranslationFileParts } from '../translations-file-flow';
import type { TranslationsFailure } from '../translations-flow';

export type { TranslationFileParts } from '../translations-file-flow';

/** `languages.list-translation-file-parts`: how many active texts each kind and area holds, and the most one translator's file takes. Rule `permissions [languages.translation.edit]`. */
export class ListTranslationFileParts extends UseCase<
  Readonly<Record<string, never>>,
  TranslationFileParts,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translation-file-parts',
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
  ): Promise<Result<TranslationFileParts, TranslationsFailure>> {
    return listTranslationFileParts(this.deps, context);
  }
}
