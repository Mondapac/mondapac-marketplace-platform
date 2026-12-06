import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import {
  removeOwnReviewPhoto,
  type RemoveOwnReviewPhotoInput,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';
import type { OwnReviewView } from '../views';

/** `reviews.remove-own-review-photo`: the author takes one photo off their own review, at any time. */
export class RemoveOwnReviewPhoto extends UseCase<
  RemoveOwnReviewPhotoInput,
  OwnReviewView,
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.remove-own-review-photo',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RemoveOwnReviewPhotoInput) {
    return removeOwnReviewPhoto(this.deps, context, input);
  }
}
