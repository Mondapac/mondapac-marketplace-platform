import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ReferralTermsRecord } from '../../domain/referral-terms';
import { PROMOTIONS_REFERRAL_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { turnOffReferralProgram } from '../referral-program-flow';

type Input = Record<string, never>;
type Output = ReferralTermsRecord;

/** `promotions.turn-off-referral-program`: stops new invites at once; asks for no code. */
export class TurnOffReferralProgram extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.turn-off-referral-program',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return turnOffReferralProgram(this.deps, context);
  }
}
