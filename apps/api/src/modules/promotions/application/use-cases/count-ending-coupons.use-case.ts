import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { endingCouponsOf, type EndingCoupons } from '../customer-messages-flow';

import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = Parameters<typeof endingCouponsOf>[2];

/** `promotions.count-ending-coupons`: how many coupons of one customer are ready and end in a time window, and the first end. Rule `system`: the automatic emails of notifications are sent by a job. Not exposed over HTTP. */
export class CountEndingCoupons extends UseCase<Input, EndingCoupons, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-ending-coupons',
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
  ): Promise<Result<EndingCoupons, PromotionsFailure>> {
    return endingCouponsOf(this.deps, context, input);
  }
}
