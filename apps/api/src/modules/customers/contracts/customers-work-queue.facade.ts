import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';

/**
 * The customers queue of the admin dashboard's work queue. Runs one use case with the caller's
 * `CallContext` unchanged, platform admins only. Not exposed over HTTP; the dashboard module
 * composes it.
 */
export interface CustomersWorkQueueFacade {
  /**
   * The buyer account deletions still waiting. `oldestAt` is the nearest scheduled date. Key
   * `customers.account-deletion-requests.view`.
   */
  deletionRequests(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;
}

/**
 * Nest token of the {@link CustomersWorkQueueFacade}, provided and exported by
 * `CustomersModule`.
 */
export const CUSTOMERS_WORK_QUEUE_FACADE = Symbol('CUSTOMERS_WORK_QUEUE_FACADE');
