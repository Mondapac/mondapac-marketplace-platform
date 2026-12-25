import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import { listAiDraftParts, type AiDraftPartsView } from '../bulk-approve-flow';
import type { TranslationsFailure } from '../translations-flow';

export type { AiDraftPartsView } from '../bulk-approve-flow';

/** `languages.list-ai-draft-parts`: the areas of the two panels that hold AI drafts of a language, with how many may be approved together and how many are read one by one. Rule `permissions [languages.translation.approve]`. */
export class ListAiDraftParts extends UseCase<
  { readonly language?: unknown },
  AiDraftPartsView,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-ai-draft-parts',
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
    input: { readonly language?: unknown },
  ): Promise<Result<AiDraftPartsView, TranslationsFailure>> {
    return listAiDraftParts(this.deps, context, input ?? {});
  }
}
