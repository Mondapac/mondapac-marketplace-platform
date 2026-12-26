import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';

/**
 * The System requests queue of the admin dashboard's work queue. Runs one use case with the
 * caller's `CallContext` unchanged. Not exposed over HTTP; the dashboard module composes it.
 */
export interface SystemRequestsWorkQueueFacade {
  /**
   * The open requests the caller may review (never their own), so the number is the caller's
   * alone: never cache it for another admin. Key `system-requests.request.view`.
   */
  toReview(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;
}

/** Nest token of the {@link SystemRequestsWorkQueueFacade}, exported by `SystemRequestsModule`. */
export const SYSTEM_REQUESTS_WORK_QUEUE_FACADE = Symbol('SYSTEM_REQUESTS_WORK_QUEUE_FACADE');
