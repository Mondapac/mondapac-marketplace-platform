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
import { ACCOUNT_DELETION_REQUESTS_VIEW } from '../../contracts/permissions';
import type { CustomersWorkQueueCountReader } from '../ports/work-queue-count.reader';

/**
 * `customers.count-deletion-requests` (dashboard, added cards PR 1): the buyer account deletions
 * still waiting (review queue). Overdue: past their scheduled date. Rule:
 * `customers.account-deletion-requests.view`. Platform admins only. One read-only unit.
 */
export class CountDeletionRequests extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.count-deletion-requests',
    rule: { kind: 'permissions', allOf: [ACCOUNT_DELETION_REQUESTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<CustomersWorkQueueCountReader>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.deletionRequests(context.market, query.now),
    );
  }
}
