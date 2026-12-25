import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MyCoupon } from '../coupon-flow';
import type { PromotionsFailure } from '../failures';
import { viewMyRewards, type MyRewards, type MyRewardsDependencies } from '../my-rewards-flow';

export type { MyCoupon, MyRewards };

type Input = Record<string, never>;

/**
 * `promotions.list-my-coupons`: the signed-in customer's own coupons, whether a code can be added, and
 * the first-order discount while it is there for them. Rule `own-resources` (customers only).
 */
export class ListMyCoupons extends UseCase<Input, MyRewards, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-my-coupons',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MyRewardsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MyRewards, PromotionsFailure>> {
    return viewMyRewards(this.deps, context);
  }
}
