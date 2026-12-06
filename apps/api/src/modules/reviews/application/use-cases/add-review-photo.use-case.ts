import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import {
  addReviewPhoto,
  type AddReviewPhotoInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { OwnReviewView } from '../views';

/** `reviews.add-review-photo`: the author adds one photo to their own review (reviews v2 phase 6); the review is held for a human. */
export class AddReviewPhoto extends UseCase<
  AddReviewPhotoInput,
  OwnReviewView,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.add-review-photo',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AddReviewPhotoInput) {
    return addReviewPhoto(this.deps, context, input);
  }
}
