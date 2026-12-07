import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_SELLER_REPLY } from '../../contracts/permissions';
import type { ReviewsFailure } from '../failures';
import { editReplyTemplate, type ReplyTemplateView } from '../reply-template-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/** `reviews.edit-reply-template`: The shop changes one of its saved reply texts. */
export class EditReplyTemplate extends UseCase<
  { readonly templateId?: unknown; readonly name?: unknown; readonly body?: unknown },
  ReplyTemplateView,
  ReviewsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.edit-reply-template',
    rule: { kind: 'permissions', allOf: [REVIEWS_SELLER_REPLY.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly templateId?: unknown; readonly name?: unknown; readonly body?: unknown },
  ) {
    return editReplyTemplate(this.deps, context, input);
  }
}

export type { ReplyTemplateView } from '../reply-template-flow';
