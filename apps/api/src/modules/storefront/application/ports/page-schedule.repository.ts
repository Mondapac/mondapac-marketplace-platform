import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ScheduledShowcase, ScheduleOutcome, ScheduleState } from '../../domain/page-schedule';

/** One schedule of a page (`storefront.page_schedules`, page editor PR 4.1). */
export interface ScheduleRecord {
  readonly id: Id<'StorefrontPageSchedule'>;
  readonly pageId: Id<'StorefrontPage'>;
  readonly state: ScheduleState;
  /** The draft the content was frozen from, its number and its last save at that moment. */
  readonly sourceVersionId: Id<'StorefrontPageVersion'>;
  readonly sourceVersionNo: number;
  readonly sourceUpdatedAt: Temporal.Instant;
  /** The frozen content (stored JSON, read back through `readContent` like a version's). */
  readonly placements: unknown;
  readonly layout: unknown;
  readonly layoutRevision: number;
  /** The frozen pending settings (stored JSON); null: the page keeps its settings. */
  readonly settings: unknown;
  readonly showcases: readonly ScheduledShowcase[];
  readonly publishAt: Temporal.Instant;
  /** When the version buyers saw before goes back up; null: no return. */
  readonly revertAt: Temporal.Instant | null;
  /** The Market's IANA zone the admin's times were read in, to show them back. */
  readonly timeZone: string;
  /** Set when the schedule published: the version it put live and the one live before. */
  readonly publishedVersionId: Id<'StorefrontPageVersion'> | null;
  readonly previousVersionId: Id<'StorefrontPageVersion'> | null;
  /** The page's own settings before the scheduled publish (stored form), for the return. */
  readonly previousSettings: unknown;
  readonly outcome: ScheduleOutcome | null;
  /** The refusal code of a `refused` outcome (`validation.failed`, a showcase's code, ...). */
  readonly outcomeCode: string | null;
  readonly ranAt: Temporal.Instant | null;
  readonly finishedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'> | null;
}

/** What a change of a schedule writes; `by` is null for the worker. */
export interface ScheduleStamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'> | null;
}

/**
 * The page schedules of one Market. Every method runs inside the caller's unit and is scoped by
 * the Market. A schedule is changed only under its page's row lock, then its own row lock.
 */
export interface PageScheduleRepository {
  /** The page's active schedule (`scheduled` or `live`), or null. */
  findActive(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<ScheduleRecord | null>;
  /** The active schedules of these pages (the page list). */
  activeOf(
    market: MarketContext,
    pageIds: readonly Id<'StorefrontPage'>[],
  ): Promise<readonly ScheduleRecord[]>;
  /** Like `findActive` by id (any state), taking the schedule row's write lock. */
  lock(market: MarketContext, id: Id<'StorefrontPageSchedule'>): Promise<ScheduleRecord | null>;
  insert(
    market: MarketContext,
    schedule: Omit<
      ScheduleRecord,
      | 'state'
      | 'publishedVersionId'
      | 'previousVersionId'
      | 'previousSettings'
      | 'outcome'
      | 'outcomeCode'
      | 'ranAt'
      | 'finishedAt'
      | 'updatedAt'
      | 'updatedBy'
    >,
  ): Promise<void>;
  /** Writes a state change; only the fields given change. */
  update(
    market: MarketContext,
    id: Id<'StorefrontPageSchedule'>,
    change: Partial<
      Pick<
        ScheduleRecord,
        | 'state'
        | 'publishedVersionId'
        | 'previousVersionId'
        | 'previousSettings'
        | 'outcome'
        | 'outcomeCode'
        | 'ranAt'
        | 'finishedAt'
      >
    >,
    stamp: ScheduleStamp,
  ): Promise<void>;
  /** Schedules waiting to publish whose time has come, oldest first, at most `limit`. */
  duePublishes(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ScheduleRecord[]>;
  /** Live schedules whose return time has come, oldest first, at most `limit`. */
  dueReturns(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ScheduleRecord[]>;
}

export const PAGE_SCHEDULE_REPOSITORY = Symbol('STOREFRONT_PAGE_SCHEDULE_REPOSITORY');
