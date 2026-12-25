import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import { countCouponList, type CouponListCounts } from '../coupon-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { CouponListDependencies } from '../promotions-dependencies';

export type { CouponListCounts };

type Input = { readonly query?: unknown };
type Output = CouponListCounts;

/** `promotions.count-admin-coupons`: how many coupons each tab of the list holds (admin viewer). */
export class CountAdminCoupons extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-admin-coupons',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<Output, PromotionListFailure>> {
    return countCouponList(this.deps, context, input);
  }
}
