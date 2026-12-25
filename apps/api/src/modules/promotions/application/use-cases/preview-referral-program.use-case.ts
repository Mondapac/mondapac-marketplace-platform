import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { previewReferralProgram, type ReferralPreview } from '../referral-program-flow';

export type { ReferralPreview };

type Input = unknown;
type Output = ReferralPreview;

/** `promotions.preview-referral-program`: the cost check of terms that are not published yet. Saves nothing. */
export class PreviewReferralProgram extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.preview-referral-program',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return previewReferralProgram(this.deps, context, input);
  }
}
