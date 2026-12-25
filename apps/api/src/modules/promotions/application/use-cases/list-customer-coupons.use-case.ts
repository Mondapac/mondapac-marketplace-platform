import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import { CUSTOMER_DATA_VIEW_KEY } from './list-customer-promotion-usages.use-case';
import { listCouponsOfCustomer, type CouponPage } from '../coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { CouponPage };

type Input = {
  readonly customerAccountId?: unknown;
  readonly limit?: unknown;
  readonly after?: unknown;
};
type Output = CouponPage;

/** `promotions.list-customer-coupons`: the personal coupons of one customer (admin viewer; the admin customer page). */
export class ListCustomerCoupons extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-customer-coupons',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key, CUSTOMER_DATA_VIEW_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return listCouponsOfCustomer(this.deps, context, input);
  }
}
