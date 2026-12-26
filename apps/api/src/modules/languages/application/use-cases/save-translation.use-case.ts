import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  saveTranslation,
  type SaveTranslationInput,
  type TranslationRowView,
  type TranslationsFailure,
} from '../translations-flow';

/** `languages.save-translation`: a translator saves the text of one key in one language of the Market. The ICU and character checks and the claim check decide its status: Reviewed at once (buyers see it within seconds), Needs approval when it is sensitive (a claim word, or a sensitive panel text), or Draft when asked. Refused in acting-as; `expectedVersion` is the version the translator saw (0 for none). Rule `permissions [languages.translation.edit]`. */
export class SaveTranslation extends UseCase<
  SaveTranslationInput,
  { readonly row: TranslationRowView },
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.save-translation',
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
    input: SaveTranslationInput,
  ): Promise<Result<{ readonly row: TranslationRowView }, TranslationsFailure>> {
    return saveTranslation(this.deps, context, input ?? {});
  }
}
