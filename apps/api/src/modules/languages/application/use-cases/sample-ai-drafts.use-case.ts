import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import { sampleAiDrafts, type BulkSampleView, type BulkPartInput } from '../bulk-approve-flow';
import type { TranslationsFailure } from '../translations-flow';

export type { BulkSampleView } from '../bulk-approve-flow';

/** `languages.sample-ai-drafts`: the drafts of one area that one approval takes: their number, a digest that names them, and a sample to read first. Rule `permissions [languages.translation.approve]`. */
export class SampleAiDrafts extends UseCase<BulkPartInput, BulkSampleView, TranslationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.sample-ai-drafts',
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
    input: BulkPartInput,
  ): Promise<Result<BulkSampleView, TranslationsFailure>> {
    return sampleAiDrafts(this.deps, context, input ?? {});
  }
}
