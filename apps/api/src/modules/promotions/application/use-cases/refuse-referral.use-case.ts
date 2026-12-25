import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_DECIDE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { refuseReferral, type ReferralCheckAsked } from '../referral-check-flow';

type Input = { readonly referralId?: unknown; readonly reason?: unknown };
type Output = ReferralCheckAsked;

/** `promotions.refuse-referral`: an admin refuses a held referral, for good. */
export class RefuseReferral extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.refuse-referral',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_DECIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return refuseReferral(this.deps, context, input);
  }
}
