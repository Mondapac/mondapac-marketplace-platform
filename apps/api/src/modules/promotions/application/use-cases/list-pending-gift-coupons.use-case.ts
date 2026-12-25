import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_GIFT_COUPON_APPROVE } from '../../contracts/permissions';
import { listPendingGiftCoupons, type PendingGiftCoupons } from '../gift-coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { CouponListDependencies } from '../promotions-dependencies';

export type { PendingGiftCoupons };

type Input = Record<string, never>;
type Output = PendingGiftCoupons;

/** `promotions.list-pending-gift-coupons`: the gift coupons that wait for a second admin. */
export class ListPendingGiftCoupons extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-pending-gift-coupons',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_GIFT_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return listPendingGiftCoupons(this.deps, context);
  }
}
