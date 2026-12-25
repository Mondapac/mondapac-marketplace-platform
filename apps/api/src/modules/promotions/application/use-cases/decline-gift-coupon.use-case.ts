import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_GIFT_COUPON_APPROVE } from '../../contracts/permissions';
import { declineGiftCoupon, type GiftCouponView } from '../gift-coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly giftId?: unknown; readonly reason?: unknown };
type Output = GiftCouponView;

/** `promotions.decline-gift-coupon`: a second admin declines a gift coupon above a limit. */
export class DeclineGiftCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.decline-gift-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_GIFT_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return declineGiftCoupon(this.deps, context, input);
  }
}
