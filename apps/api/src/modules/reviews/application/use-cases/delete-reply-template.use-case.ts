import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_SELLER_REPLY } from '../../contracts/permissions';
import type { ReviewsFailure } from '../failures';
import { deleteReplyTemplate } from '../reply-template-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/** `reviews.delete-reply-template`: The shop deletes one of its saved reply texts. */
export class DeleteReplyTemplate extends UseCase<
  { readonly templateId?: unknown },
  { readonly deleted: true },
  ReviewsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.delete-reply-template',
    rule: { kind: 'permissions', allOf: [REVIEWS_SELLER_REPLY.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly templateId?: unknown }) {
    return deleteReplyTemplate(this.deps, context, input);
  }
}

