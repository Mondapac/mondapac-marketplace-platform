import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PointsCouponGift } from '../../contracts/promotions-points.facade';
import type { PromotionsFailure } from '../failures';
import { canGivePointsCoupons } from '../points-coupon-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.check-points-coupons`: which coupons for points the signed-in customer could be given
 * now (rule `own-resources`, customers only, never an acting-as session). Not exposed over HTTP:
 * loyalty asks through the promotions points facade.
 */
export class CheckPointsCoupons extends UseCase<
  readonly PointsCouponGift[],
  readonly boolean[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.check-points-coupons',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    gifts: readonly PointsCouponGift[],
  ): Promise<Result<readonly boolean[], PromotionsFailure>> {
    return canGivePointsCoupons(this.deps, context, gifts);
  }
}
