import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionListDependencies } from '../promotions-dependencies';
import { viewReview, type ReviewDetailView } from '../review-list-flow';

/** `promotions.view-promotion-review`: one entry of the review queue with what an admin needs to decide it. */
export class ViewPromotionReview extends UseCase<
  { readonly reviewId?: unknown },
  ReviewDetailView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-promotion-review',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly reviewId?: unknown }) {
    return viewReview(this.deps, context, input);
  }
}

export type { ReviewDetailView } from '../review-list-flow';
