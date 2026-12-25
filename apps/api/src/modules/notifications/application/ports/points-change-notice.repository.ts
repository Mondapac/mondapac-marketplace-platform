import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { NoticeRecord } from '../../domain/points-change-notice';

/** One buyer's mail about one published version of the points program. */
export interface PointsChangeNoticeKey {
  readonly version: number;
  readonly accountId: Id<'Account'>;
}

/**
 * Who was told about a change of the points program (`notifications.points_change_notices`): ids,
 * counts and instants only. Every method runs in the open unit of the use case, through the
 * Market-scoped client.
 */
export interface PointsChangeNoticeRepository {
  recordsOf(
    market: MarketContext,
    version: number,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, NoticeRecord>>;

  /**
   * Takes one attempt: the first writes the row, a later one counts from the `attempts` that was
   * read. True only for the caller that got it, so overlapping runs try once.
   */
  take(
    market: MarketContext,
    key: PointsChangeNoticeKey,
    attempts: number,
    at: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ): Promise<boolean>;

  markSent(market: MarketContext, key: PointsChangeNoticeKey, at: Temporal.Instant): Promise<void>;

  /** Deletes up to `limit` rows created before `cutoff`, oldest first; answers how many. */
  purgeCreatedBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    limit: number,
  ): Promise<number>;
}

export const POINTS_CHANGE_NOTICE_REPOSITORY = Symbol('POINTS_CHANGE_NOTICE_REPOSITORY');
