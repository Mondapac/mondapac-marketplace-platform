import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  countAdminWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import { REVIEWS_MODERATION_QUEUE } from '../../contracts/permissions';
import type { ReviewsWorkQueueCountReader } from '../ports/work-queue-count.reader';

/**
 * `reviews.count-moderation-disputed-reviews` (the lawyer's answer 15, admin tasks): the reviews a shop's
 * dispute of an illness hid until a moderator has checked them. Overdue: their check was due before
 * now, by the Market's hours, not by the age limit of the other queues.
 * Rule: the key `reviews.moderation.queue`, platform admins only. One read-only unit; a count
 * only, never review text or a buyer.
 */
export class CountModerationDisputedReviews extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.count-moderation-disputed-reviews',
    rule: { kind: 'permissions', allOf: [REVIEWS_MODERATION_QUEUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<ReviewsWorkQueueCountReader> & {
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.moderationDisputed(context.market, this.deps.clock.now()),
    );
  }
}
