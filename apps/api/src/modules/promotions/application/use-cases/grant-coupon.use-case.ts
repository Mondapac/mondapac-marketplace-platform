import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import { giveGiftCoupon, type GiftCouponView, type GiveGiftCouponInput } from '../gift-coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { GiftCouponView };

type Input = GiveGiftCouponInput;
type Output = GiftCouponView;

/** `promotions.grant-coupon`: an admin gives one customer a personal coupon of a batch-code promotion. Above the Market's limits for one customer or one admin a month it waits for a second admin instead. */
export class GrantCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.grant-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return giveGiftCoupon(this.deps, context, input);
  }
}
