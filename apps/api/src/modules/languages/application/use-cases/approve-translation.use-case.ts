import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  approveTranslation,
  type ApproveTranslationInput,
  type TranslationRowView,
  type TranslationsFailure,
} from '../translations-flow';

export { MAX_APPROVED_KEYS } from '../translations-flow';

/** `languages.approve-translation`: a second person approves a sensitive text that waits for approval (a claim word, a sensitive panel text, or a protected text of an email, which also takes a two-step code). The approver is never the author (`translations.own-text`); the checks run again before it goes live. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class ApproveTranslation extends UseCase<
  ApproveTranslationInput,
  { readonly row: TranslationRowView; readonly rows: readonly TranslationRowView[] },
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.approve-translation',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ApproveTranslationInput,
  ): Promise<
    Result<
      { readonly row: TranslationRowView; readonly rows: readonly TranslationRowView[] },
      TranslationsFailure
    >
  > {
    return approveTranslation(this.deps, context, input ?? {});
  }
}
