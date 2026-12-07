import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_SELLER_REPLY } from '../../contracts/permissions';
import type { ReviewsFailure } from '../failures';
import { listReplyTemplates, type ReplyTemplateView } from '../reply-template-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/** `reviews.list-reply-templates`: The shop's saved reply texts, oldest first. */
export class ListReplyTemplates extends UseCase<
  void,
  readonly ReplyTemplateView[],
  ReviewsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.list-reply-templates',
    rule: { kind: 'permissions', allOf: [REVIEWS_SELLER_REPLY.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listReplyTemplates(this.deps, context);
  }
}

export type { ReplyTemplateView } from '../reply-template-flow';
