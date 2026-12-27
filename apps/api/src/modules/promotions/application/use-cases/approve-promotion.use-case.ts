import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_GIFT_COUPON_APPROVE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { approvePromotion, type DecidedPromotion } from '../promotion-approval-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly approvalId?: unknown };

/** `promotions.approve-promotion`: a second admin approves a platform promotion that can give one buyer more than the limit, with a fresh two-step code; it goes live. */
export class ApprovePromotion extends UseCase<Input, DecidedPromotion, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.approve-promotion',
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
    return approvePromotion(this.deps, context, input);
  }
}
