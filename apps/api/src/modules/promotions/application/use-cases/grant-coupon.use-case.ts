import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import { grantCoupon, type CouponView, type GrantCouponInput } from '../coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { CouponView };

type Input = GrantCouponInput;
type Output = CouponView;

/** `promotions.grant-coupon`: an admin gives one customer a personal coupon of a batch-code promotion. A coupon that puts more of the platform's money at stake than the Market threshold needs a fresh two-step code. */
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
    return grantCoupon(this.deps, context, input);
  }
}
