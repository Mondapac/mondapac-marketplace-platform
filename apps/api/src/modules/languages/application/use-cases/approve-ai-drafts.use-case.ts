import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import { approveAiDrafts, type BulkApprovalView, type BulkPartInput } from '../bulk-approve-flow';
import type { TranslationsFailure } from '../translations-flow';

export type { BulkApprovalView } from '../bulk-approve-flow';

/** `languages.approve-ai-drafts`: approves the AI drafts that the digest names (ADR-0068 decision 5): of a language, a place or an area, the sensitive and doubtful ones too. Protected texts of the mails take a two-step code, and a text that needs two people then waits for the second. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class ApproveAiDrafts extends UseCase<
  BulkPartInput & { readonly digest?: unknown },
  BulkApprovalView,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.approve-ai-drafts',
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
    input: BulkPartInput & { readonly digest?: unknown },
  ): Promise<Result<BulkApprovalView, TranslationsFailure>> {
    return approveAiDrafts(this.deps, context, input ?? {});
  }
}
