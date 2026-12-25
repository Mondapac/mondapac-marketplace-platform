import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CouponOptions } from '../apology-flow';
import { PROMOTIONS_REFERRAL_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { viewReferralOptions } from '../referral-program-flow';

type Input = Record<string, never>;
type Output = CouponOptions;

/** `promotions.view-referral-options`: the promotions a referral coupon can come from. */
export class ViewReferralOptions extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-referral-options',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return viewReferralOptions(this.deps, context);
  }
}
