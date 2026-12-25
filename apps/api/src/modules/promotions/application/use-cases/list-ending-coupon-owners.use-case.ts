import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { couponOwnersOfEnding, type CouponOwnersPage } from '../customer-messages-flow';

import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = Parameters<typeof couponOwnersOfEnding>[2];

/** `promotions.list-ending-coupon-owners`: a page of the customers who may have a coupon that ends in a time window. Rule `system`: the automatic emails of notifications are sent by a job. Not exposed over HTTP. */
export class ListEndingCouponOwners extends UseCase<Input, CouponOwnersPage, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-ending-coupon-owners',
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
    input: Input,
  ): Promise<Result<CouponOwnersPage, PromotionsFailure>> {
    return couponOwnersOfEnding(this.deps, context, input);
  }
}
