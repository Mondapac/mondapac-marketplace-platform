import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type {
  CouponFigures,
  DiscountCostFailure,
  DiscountCostRequest,
} from '../../contracts/promotions-reporting.facade';
import { couponFigures, type CouponFiguresDependencies } from '../coupon-figures-flow';

/**
 * `promotions.view-coupon-figures` (marketing plan PR 1.6): the platform's coupons that ended unused
 * in a window, those ready now, and what apology coupons took, for Analytics > Marketing. The keys of
 * `promotions.sum-discount-cost`, a platform admin acting as themselves only; the apology uses need
 * `promotions.promotion.view` too and are left out without it.
 */
export class ViewCouponFigures extends UseCase<
  DiscountCostRequest,
  CouponFigures,
  DiscountCostFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-coupon-figures',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponFiguresDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DiscountCostRequest,
  ): Promise<Result<CouponFigures, DiscountCostFailure>> {
    return couponFigures(this.deps, context, input);
  }
}
