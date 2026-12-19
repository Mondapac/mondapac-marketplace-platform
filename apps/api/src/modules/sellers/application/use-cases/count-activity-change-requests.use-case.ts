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
import { SELLERS_BUSINESS_ACTIVITY_MANAGE } from '../../contracts/permissions';
import type { SellersWorkQueueCountReader } from '../ports/work-queue-count.reader';

/**
 * `sellers.count-activity-change-requests` (business activities v2 phase 3): the sellers' open
 * business activity change requests, the Requests queue's Open view. Overdue: asked before the
 * age limit; oldest: the longest-waiting request. Rule: the key `sellers.business-activity.manage`
 * (who decides them), platform admins only. One read-only unit.
 */
export class CountActivityChangeRequests extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.count-activity-change-requests',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<SellersWorkQueueCountReader>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.activityChangeRequests(context.market, query.now, query.staleBefore),
    );
  }
}
