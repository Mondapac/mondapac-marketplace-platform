import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';
import { countReviewList, type ReviewListCounts } from '../review-list-flow';

/** `promotions.count-review-queue`: how many entries each tab of the review queue holds. */
export class CountReviewQueue extends UseCase<
  { readonly query?: unknown },
  ReviewListCounts,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-review-queue',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countReviewList(this.deps, context, input);
  }
}

export type { ReviewListCounts } from '../review-list-flow';
