import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_GIFT_COUPON_APPROVE } from '../../contracts/permissions';
import { approveGiftCoupon, type GiftCouponView } from '../gift-coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { CouponListDependencies } from '../promotions-dependencies';

type Input = { readonly giftId?: unknown };
type Output = GiftCouponView;

/** `promotions.approve-gift-coupon`: a second admin gives a gift coupon above a limit, with a fresh two-step code. It also takes the permission to see customers. */
export class ApproveGiftCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.approve-gift-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_GIFT_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return approveGiftCoupon(this.deps, context, input);
  }
}
