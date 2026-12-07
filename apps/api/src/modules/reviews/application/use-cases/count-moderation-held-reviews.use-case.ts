import type { CallContext, Result } from '@mondapac/shared-kernel';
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
 * `reviews.count-moderation-held-reviews` (reviews v2 phase 7, admin tasks): The reviews held for a moderator, the Held tab of the moderation queue (today queue). Overdue: held before the age limit.
 * Rule: the key `reviews.moderation.queue`, platform admins only. One read-only unit; a count
 * only, never review text or a buyer.
 */
export class CountModerationHeldReviews extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.count-moderation-held-reviews',
    rule: { kind: 'permissions', allOf: [REVIEWS_MODERATION_QUEUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<ReviewsWorkQueueCountReader>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.moderationHeld(context.market, query.staleBefore),
    );
  }
}
