import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { viewReferralProgram, type ReferralProgramView } from '../referral-program-flow';

export type { ReferralProgramView };

type Input = Record<string, never>;
type Output = ReferralProgramView;

/** `promotions.view-referral-program`: the buyer referral reward as published last, with the Market's limits. */
export class ViewReferralProgram extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-referral-program',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return viewReferralProgram(this.deps, context);
  }
}
