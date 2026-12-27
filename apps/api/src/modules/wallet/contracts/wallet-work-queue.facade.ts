import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';

/**
 * The wallet queue of the admin dashboard's work queue. Runs one use case with the caller's
 * `CallContext` unchanged, platform admins only. Not exposed over HTTP; the dashboard module
 * composes it.
 */
export interface WalletWorkQueueFacade {
  /**
   * The admin credits and the settlements of a customer's credit that wait for a second admin's
   * decision, not expired. Key
   * `wallet.credit.view`.
   */
  creditRequests(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;
}

/** Nest token of the {@link WalletWorkQueueFacade}, provided and exported by `WalletModule`. */
export const WALLET_WORK_QUEUE_FACADE = Symbol('WALLET_WORK_QUEUE_FACADE');
