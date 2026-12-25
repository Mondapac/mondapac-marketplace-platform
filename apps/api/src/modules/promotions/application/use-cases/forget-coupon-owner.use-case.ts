import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { forgetCouponOwner } from '../coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly accountId?: unknown };
type Output = { readonly coupons: number };

/** `promotions.forget-coupon-owner`: account erasure ends the open coupons of the customer. Rule `system`: the customers deletion job calls it through the promotions privacy facade. Not exposed over HTTP. */
export class ForgetCouponOwner extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.forget-coupon-owner',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return forgetCouponOwner(this.deps, context, input);
  }
}
