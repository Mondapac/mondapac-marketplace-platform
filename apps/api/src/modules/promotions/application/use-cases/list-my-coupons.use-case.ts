import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { listMyCoupons, type MyCoupon } from '../coupon-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { MyCoupon };

type Input = Record<string, never>;
type Output = { readonly coupons: readonly MyCoupon[] };

/** `promotions.list-my-coupons`: the signed-in customer's own coupons. Rule `own-resources` (customers only). */
export class ListMyCoupons extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-my-coupons',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return listMyCoupons(this.deps, context);
  }
}
