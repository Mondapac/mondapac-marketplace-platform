import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import {
  readReviewPhoto,
  type ReadReviewPhotoInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { ReviewPhotoBytes } from '../photo-flow';

/** `reviews.read-own-review-photo`: the author reads a rendition of their own photo, in any status of the review. */
export class ReadOwnReviewPhoto extends UseCase<
  ReadReviewPhotoInput,
  ReviewPhotoBytes,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.read-own-review-photo',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReadReviewPhotoInput) {
    return readReviewPhoto(this.deps, context, input, 'author');
  }
}
