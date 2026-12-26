import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { NoticeRecord } from '../../domain/points-change-notice';
import type { ReminderDays } from '../../domain/points-end-reminder';

/** One reminder of one buyer about one end: an end that moves is announced again. */
export interface PointsEndReminderKey {
  readonly accountId: Id<'Account'>;
  readonly endsAt: Temporal.Instant;
  readonly days: ReminderDays;
}

/**
 * Who was reminded that points end (`notifications.points_end_reminders`): ids, counts and instants
 * only. Every method runs in the open unit of the use case, through the Market-scoped client.
 */
export interface PointsEndReminderRepository {
  /** What was tried for these buyers. */
  recordsOf(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<readonly (PointsEndReminderKey & NoticeRecord)[]>;

  /**
   * Takes one attempt: the first writes the row, a later one counts from the `attempts` that was
   * read. True only for the caller that got it, so overlapping runs try once.
   */
  take(
    market: MarketContext,
    key: PointsEndReminderKey,
    attempts: number,
    at: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ): Promise<boolean>;

  markSent(market: MarketContext, key: PointsEndReminderKey, at: Temporal.Instant): Promise<void>;

  /** Deletes up to `limit` rows whose points ended before `cutoff`; answers how many. */
  purgeEndedBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number): Promise<number>;
}

export const POINTS_END_REMINDER_REPOSITORY = Symbol('POINTS_END_REMINDER_REPOSITORY');
