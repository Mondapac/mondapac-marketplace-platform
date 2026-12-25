import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_APOLOGY_COUPON_GIVE } from '../../contracts/permissions';
import { viewApologyOptions, type ApologyOptions, type CouponOptions } from '../apology-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { ApologyOptions, CouponOptions };

type Input = Record<string, never>;
type Output = ApologyOptions;

/** `promotions.view-apology-coupon-options`: what the apology form offers, with the caller's own limits. */
export class ViewApologyCouponOptions extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-apology-coupon-options',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_APOLOGY_COUPON_GIVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return viewApologyOptions(this.deps, context);
  }
}
