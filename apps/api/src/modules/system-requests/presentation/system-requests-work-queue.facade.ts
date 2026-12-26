import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountRequestsToReview } from '../application/use-cases/count-requests-to-review.use-case';
import type { SystemRequestsWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class SystemRequestsWorkQueueFacadeImplementation implements SystemRequestsWorkQueueFacade {
  constructor(private readonly toReviewUseCase: CountRequestsToReview) {}

  toReview(context: CallContext, query: WorkQueueCountQuery) {
    return this.toReviewUseCase.execute(context, query);
  }
}
