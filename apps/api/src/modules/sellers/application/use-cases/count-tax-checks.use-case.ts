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
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';
import type { SellersWorkQueueCountReader } from '../ports/work-queue-count.reader';

/**
 * `sellers.count-tax-checks` (tax section PR 1.2): the approved sellers the business register
 * contradicts, the Sellers list with the filter `taxCheck=open`. Overdue: the day to settle a difference
 * has passed; oldest: the check that was opened first. Rule: the key `sellers.tax-registration.view`,
 * platform admins only. One read-only unit.
 */
export class CountTaxChecks extends UseCase<WorkQueueCountQuery, WorkQueueCount, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.count-tax-checks',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_VIEW.key] },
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
      counts.taxChecks(context.market, query.now, query.staleBefore),
    );
  }
}
