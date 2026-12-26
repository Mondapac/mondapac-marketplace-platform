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
import type { WorkQueueCountQuery } from '../../../../platform/work-queue/work-queue-count';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { OrdersInProgress } from '../../domain/fulfilment-stage';
import type { WorkQueueCountReader } from '../ports/work-queue-count.reader';

export type OrdersInProgressQuery = Pick<WorkQueueCountQuery, 'signal'>;

/**
 * `ordering.count-orders-in-progress` (dashboard v3, PR 2): how many orders stand at each open
 * stage now, each number the one on that chip of the Orders list. Rule: the key
 * `ordering.order.view`, platform admins only. One read-only unit.
 */
export class CountOrdersInProgress extends UseCase<
  OrdersInProgressQuery,
  OrdersInProgress,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.count-orders-in-progress',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<WorkQueueCountReader>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: OrdersInProgressQuery,
  ): Promise<Result<OrdersInProgress, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.ordersInProgress(context.market, query.signal),
    );
  }
}
