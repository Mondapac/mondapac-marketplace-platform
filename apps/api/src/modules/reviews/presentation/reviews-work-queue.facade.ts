import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountModerationHeldReviews } from '../application/use-cases/count-moderation-held-reviews.use-case';
import type { CountModerationDisputedReviews } from '../application/use-cases/count-moderation-disputed-reviews.use-case';
import type { CountModerationReportedReviews } from '../application/use-cases/count-moderation-reported-reviews.use-case';
import type { CountSellerUnansweredReviews } from '../application/use-cases/count-seller-unanswered-reviews.use-case';
import type { ReviewsWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class ReviewsWorkQueueFacadeImplementation implements ReviewsWorkQueueFacade {
  constructor(
    private readonly unanswered: CountSellerUnansweredReviews,
    private readonly held: CountModerationHeldReviews,
    private readonly reported: CountModerationReportedReviews,
    private readonly disputed: CountModerationDisputedReviews,
  ) {}

  sellerUnanswered(context: CallContext, query: WorkQueueCountQuery) {
    return this.unanswered.execute(context, query);
  }

  moderationHeld(context: CallContext, query: WorkQueueCountQuery) {
    return this.held.execute(context, query);
  }

  moderationReported(context: CallContext, query: WorkQueueCountQuery) {
    return this.reported.execute(context, query);
  }

  moderationDisputed(context: CallContext, query: WorkQueueCountQuery) {
    return this.disputed.execute(context, query);
  }
}
