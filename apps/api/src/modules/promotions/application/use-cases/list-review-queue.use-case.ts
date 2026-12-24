import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';
import { listReviewPage, type ReviewListPage } from '../review-list-flow';

/** `promotions.list-review-queue`: one page of the review queue of seller promotions. */
export class ListReviewQueue extends UseCase<
  { readonly query?: unknown },
  ReviewListPage,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-review-queue',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listReviewPage(this.deps, context, input);
  }
}

export { REVIEW_REASONS, REVIEW_STATUSES } from '../ports/review-queue.repository';
export { REVIEW_EXPORT_COLUMNS, REVIEW_LIST_SORTS, REVIEW_LIST_VIEWS } from '../review-list-flow';
export type { ReviewListPage, ReviewListRow } from '../review-list-flow';
