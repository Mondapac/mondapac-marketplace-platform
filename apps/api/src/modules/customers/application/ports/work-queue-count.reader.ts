import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCount } from '../../../../platform/work-queue/work-queue-count';

export const CUSTOMERS_WORK_QUEUE_COUNT_READER = Symbol('CUSTOMERS_WORK_QUEUE_COUNT_READER');

/** The count behind the dashboard's customers queue: a few indexed counts, never a page read. */
export interface CustomersWorkQueueCountReader {
  /**
   * The deletion requests still `pending`. Overdue: past their scheduled date; `oldestAt` is the
   * nearest one.
   */
  deletionRequests(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount>;
}
