import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_MODERATION_QUEUE } from '../../contracts/permissions';
import {
  readReviewPhoto,
  type ReadReviewPhotoInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { ReviewPhotoBytes } from '../photo-flow';

/** `reviews.read-moderation-review-photo`: a moderator reads a rendition of any active photo of the Market. */
export class ReadModerationReviewPhoto extends UseCase<
  ReadReviewPhotoInput,
  ReviewPhotoBytes,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.read-moderation-review-photo',
    rule: { kind: 'permissions', allOf: [REVIEWS_MODERATION_QUEUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReadReviewPhotoInput) {
    return readReviewPhoto(this.deps, context, input, 'moderator');
  }
}
