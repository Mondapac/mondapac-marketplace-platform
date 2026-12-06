import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import {
  readReviewPhoto,
  type ReadReviewPhotoInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { ReviewPhotoBytes } from '../photo-flow';

/** `reviews.read-public-review-photo`: a rendition of a photo of a published review, while the Market shows photos. */
export class ReadPublicReviewPhoto extends UseCase<
  ReadReviewPhotoInput,
  ReviewPhotoBytes,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.read-public-review-photo',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReadReviewPhotoInput) {
    return readReviewPhoto(this.deps, context, input, 'public');
  }
}
