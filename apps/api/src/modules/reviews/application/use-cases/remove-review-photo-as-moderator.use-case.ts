import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_MODERATION_MODERATE } from '../../contracts/permissions';
import {
  removePhotoAsModerator,
  type RemovePhotoAsModeratorInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { ModerationDetailView } from '../moderation-flow';

/** `reviews.remove-review-photo-as-moderator`: a moderator takes one photo off a review with a reason code; spends the admin's two-step proof and is audited. */
export class RemoveReviewPhotoAsModerator extends UseCase<
  RemovePhotoAsModeratorInput,
  ModerationDetailView,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.remove-review-photo-as-moderator',
    rule: { kind: 'permissions', allOf: [REVIEWS_MODERATION_MODERATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RemovePhotoAsModeratorInput) {
    return removePhotoAsModerator(this.deps, context, input);
  }
}
