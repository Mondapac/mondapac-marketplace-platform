import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  sweepReviewPhotoFiles,
  type ReviewPhotoDependencies,
  type ReviewPhotoFailure,
} from '../photo-flow';

/**
 * `reviews.sweep-review-photo-files`: the worker deletes the files of leaving photos, then their
 * rows (rule `system`). Runs whether reviews are on or off.
 */
export class SweepReviewPhotoFiles extends UseCase<
  Record<string, never>,
  { readonly deleted: number; readonly failed: number },
  ReviewPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.sweep-review-photo-files',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewPhotoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return sweepReviewPhotoFiles(this.deps, context);
  }
}
