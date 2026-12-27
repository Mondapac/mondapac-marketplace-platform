import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_GIFT_COUPON_APPROVE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { declinePromotion, type DecidedPromotion } from '../promotion-approval-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly approvalId?: unknown };

/** `promotions.decline-promotion`: a second admin declines such a promotion; it is stopped for good. */
export class DeclinePromotion extends UseCase<Input, DecidedPromotion, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.decline-promotion',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_GIFT_COUPON_APPROVE.key] },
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
  ): Promise<Result<DecidedPromotion, PromotionsFailure>> {
    return declinePromotion(this.deps, context, input);
  }
}
