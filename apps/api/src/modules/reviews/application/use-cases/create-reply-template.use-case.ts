import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_SELLER_REPLY } from '../../contracts/permissions';
import type { ReviewsFailure } from '../failures';
import { createReplyTemplate, type ReplyTemplateView } from '../reply-template-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/** `reviews.create-reply-template`: The shop saves a reply text (a name and the text). */
export class CreateReplyTemplate extends UseCase<
  { readonly name?: unknown; readonly body?: unknown },
  ReplyTemplateView,
  ReviewsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.create-reply-template',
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
    input: { readonly name?: unknown; readonly body?: unknown },
  ) {
    return createReplyTemplate(this.deps, context, input);
  }
}

export type { ReplyTemplateView } from '../reply-template-flow';
