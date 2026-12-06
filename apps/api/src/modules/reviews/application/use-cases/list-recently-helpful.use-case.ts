import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RecentlyHelpfulPage } from '../../contracts/reviews.facade';
import {
  recentlyHelpfulReviews,
  type RecentlyHelpfulFailure,
  type RecentlyHelpfulInput,
} from '../helpful-notice-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/**
 * `reviews.list-recently-helpful`: the published reviews that got a helpful vote lately, with
 * their author and count now, for notifications' "your review was marked helpful" notice
 * (reviews v2 phase 5b; rule `system`).
 */
export class ListRecentlyHelpfulReviews extends UseCase<
  RecentlyHelpfulInput,
  RecentlyHelpfulPage,
  RecentlyHelpfulFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.list-recently-helpful',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecentlyHelpfulInput) {
    return recentlyHelpfulReviews(this.deps, context, input);
  }
}
