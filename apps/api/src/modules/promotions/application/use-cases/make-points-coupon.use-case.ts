import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  MakePointsCouponAnswer,
  MakePointsCouponInput,
} from '../../contracts/promotions-points.facade';
import type { PromotionsFailure } from '../failures';
import { makePointsCoupon } from '../points-coupon-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.make-points-coupon`: the coupon a buyer took for points. Rule `system`: loyalty asks
 * through the promotions points facade once it holds the points. Not exposed over HTTP, and no AI tool.
 */
export class MakePointsCoupon extends UseCase<
  MakePointsCouponInput,
  MakePointsCouponAnswer,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.make-points-coupon',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MakePointsCouponInput,
  ): Promise<Result<MakePointsCouponAnswer, PromotionsFailure>> {
    return makePointsCoupon(this.deps, context, input);
  }
}
