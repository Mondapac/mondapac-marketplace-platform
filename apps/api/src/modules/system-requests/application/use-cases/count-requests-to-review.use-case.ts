import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import { SYSTEM_REQUESTS_REQUEST_VIEW } from '../../contracts/permissions';
import { reviewQueueCount } from '../list-flow';
import type { SystemRequestsDependencies } from '../system-requests-dependencies';

/**
 * `system-requests.count-requests-to-review` (dashboard, added cards PR 1): the open requests the
 * caller may review, for the dashboard's work queue. Each admin has their own number.
 */
export class CountRequestsToReview extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'system-requests.count-requests-to-review',
    rule: { kind: 'permissions', allOf: [SYSTEM_REQUESTS_REQUEST_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SystemRequestsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, query: WorkQueueCountQuery) {
    return reviewQueueCount(this.deps, context, query);
  }
}
