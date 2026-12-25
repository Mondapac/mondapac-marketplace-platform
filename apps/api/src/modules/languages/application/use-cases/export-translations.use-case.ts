import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  exportTranslations,
  type ExportTranslationsFailure,
  type ExportTranslationsInput,
  type TranslationFile,
} from '../translations-file-flow';

export type { TranslationFile } from '../translations-file-flow';

/** `languages.export-translations`: a translator's XLSX file of one language, or of one kind, area and part of it (at most 5,000 active keys, each with its English, a note, the text so far and the fingerprint of the English). Writes one audit row. Rule `permissions [languages.translation.edit]`. */
export class ExportTranslations extends UseCase<
  ExportTranslationsInput,
  TranslationFile,
  ExportTranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.export-translations',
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
    input: ExportTranslationsInput,
  ): Promise<Result<TranslationFile, ExportTranslationsFailure>> {
    return exportTranslations(this.deps, context, input ?? {});
  }
}
