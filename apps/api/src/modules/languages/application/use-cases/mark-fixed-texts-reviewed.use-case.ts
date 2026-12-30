import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import {
  markFixedTextsReviewed,
  type FixedTextFlagsDependencies,
  type FixedTextFlagsFailure,
  type MarkFixedTextsReviewedInput,
} from '../fixed-text-flags-flow';

/** `languages.mark-fixed-texts-reviewed`: a person says that the flagged names of one fixed list are right; the flags go and no name changes. Names that moved since they were read refuse it. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class MarkFixedTextsReviewed extends UseCase<
  MarkFixedTextsReviewedInput,
  { readonly marked: number },
  FixedTextFlagsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.mark-fixed-texts-reviewed',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FixedTextFlagsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MarkFixedTextsReviewedInput,
  ): Promise<Result<{ readonly marked: number }, FixedTextFlagsFailure>> {
    return markFixedTextsReviewed(this.deps, context, input);
  }
}
