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
import { WALLET_CREDIT_VIEW } from '../../contracts/permissions';
import type { WalletWorkQueueCountReader } from '../ports/work-queue-count.reader';

/**
 * `wallet.count-credit-requests` (dashboard, added cards PR 1): the admin credits and the
 * settlements of a customer's credit waiting for a second admin (today queue). Overdue: asked for before the age limit. Rule: `wallet.credit.view`,
 * the Credit requests key. Platform admins only. One read-only unit.
 */
export class CountCreditRequests extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.count-credit-requests',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<WalletWorkQueueCountReader>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, (counts) =>
      counts.creditRequests(context.market, query.now, query.staleBefore),
    );
  }
}
