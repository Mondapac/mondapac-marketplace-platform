import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import {
  exportTranslationGroups,
  type TranslationGroupListInput,
  type TranslationListDependencies,
} from '../translation-list-flow';
import type { ExportFile } from '../../../../platform/list-export';
import type { TranslationsFailure } from '../translations-flow';

/** The export refuses more rows than the cap. */
type ExportTooLarge = {
  readonly code: 'batch.too-large';
  readonly max: number;
  readonly total?: number;
};

/** `languages.export-translation-groups`: The list (or the chosen rows) as a CSV or XLSX file. Rule `permissions [languages.translation.edit]`. */
export class ExportTranslationGroups extends UseCase<
  TranslationGroupListInput,
  ExportFile,
  TranslationsFailure | ExportTooLarge
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.export-translation-groups',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: TranslationGroupListInput,
  ): Promise<Result<ExportFile, TranslationsFailure | ExportTooLarge>> {
    return exportTranslationGroups(this.deps, context, input);
  }
}
