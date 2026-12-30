import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import {
  markHumanReviewed,
  type HumanReviewedView,
  type MarkHumanReviewedInput,
} from '../human-review-flow';
import type { TranslationsDependencies } from '../translations-dependencies';
import type { TranslationsFailure } from '../translations-flow';

/** `languages.mark-human-reviewed`: a person says that texts with the flag "Needs human review" are right; the flag goes and nothing else changes. A text that moved since it was read keeps its flag. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class MarkHumanReviewed extends UseCase<
  MarkHumanReviewedInput,
  HumanReviewedView,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.mark-human-reviewed',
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
    input: MarkHumanReviewedInput,
  ): Promise<Result<HumanReviewedView, TranslationsFailure>> {
    return markHumanReviewed(this.deps, context, input ?? {});
  }
}
