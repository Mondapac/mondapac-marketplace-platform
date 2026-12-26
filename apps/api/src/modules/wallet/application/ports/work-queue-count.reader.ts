import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCount } from '../../../../platform/work-queue/work-queue-count';

export const WALLET_WORK_QUEUE_COUNT_READER = Symbol('WALLET_WORK_QUEUE_COUNT_READER');

/** The count behind the dashboard's wallet queue: a few indexed counts, never a page read. */
export interface WalletWorkQueueCountReader {
  /**
   * The admin credit requests still `pending` and not past their expiry. Overdue: asked for before
   * the age limit.
   */
  creditRequests(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount>;
}
