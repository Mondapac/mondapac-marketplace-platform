import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  importTranslations,
  type ImportTranslationsInput,
  type TranslationFileFailure,
  type TranslationImportReport,
} from '../translations-file-flow';

export type {
  ImportRefusedRow,
  TranslationFileFailure,
  TranslationImportReport,
} from '../translations-file-flow';

/** `languages.import-translations`: applies the translator's XLSX file to one language (or, with `dryRun`, only checks it). Each row is saved through the same checks as a save in the list: Reviewed, Needs approval for a claim word or a sensitive panel text, or Draft with `asDraft`. A row whose English changed since the file was made, or whose text a check refuses, is refused and listed. Refused in an acting-as session. Rule `permissions [languages.translation.edit]`. */
export class ImportTranslations extends UseCase<
  ImportTranslationsInput,
  TranslationImportReport,
  TranslationFileFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.import-translations',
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
    input: ImportTranslationsInput,
  ): Promise<Result<TranslationImportReport, TranslationFileFailure>> {
    return importTranslations(this.deps, context, input ?? {});
  }
}
