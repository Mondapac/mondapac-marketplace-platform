import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import { listCouponPage, type CouponListPage } from '../coupon-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { CouponListDependencies } from '../promotions-dependencies';

export {
  COUPON_EXPORT_COLUMNS,
  COUPON_KINDS,
  COUPON_LIST_SORTS,
  COUPON_LIST_VIEWS,
  COUPON_MODES,
  type CouponListRow,
} from '../coupon-list-flow';
export { COUPON_LIST_STATUSES } from '../ports/coupon-list.reader';
export type { CouponListPage };

type Input = { readonly query?: unknown };
type Output = CouponListPage;

/** `promotions.list-admin-coupons`: one page of the platform's codes and personal coupons (admin viewer). */
export class ListAdminCoupons extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-admin-coupons',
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
    return listCouponPage(this.deps, context, input);
  }
}
