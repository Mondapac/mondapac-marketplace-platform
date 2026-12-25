import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  approveTranslation,
  type TranslationRowView,
  type TranslationsFailure,
} from '../translations-flow';

/** `languages.approve-translation`: a second person approves a sensitive text that waits for approval (a claim word, or a sensitive panel text). The approver is never the author (`translations.own-text`); the checks run again before it goes live. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class ApproveTranslation extends UseCase<
  { readonly language?: unknown; readonly key?: unknown; readonly expectedVersion?: unknown },
  { readonly row: TranslationRowView },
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
    input: {
      readonly language?: unknown;
      readonly key?: unknown;
      readonly expectedVersion?: unknown;
    },
  ): Promise<Result<{ readonly row: TranslationRowView }, TranslationsFailure>> {
    return approveTranslation(this.deps, context, input ?? {});
  }
}
