import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { ACTIVE_SCHEDULE_STATES } from '../../domain/page-schedule';
import type {
  PageScheduleRepository,
  ScheduleRecord,
  ScheduleStamp,
} from '../ports/page-schedule.repository';

type Stored = ScheduleRecord & { readonly marketId: string };

/** An in-memory `PageScheduleRepository` for unit tests: one active schedule per page. */
export class InMemoryPageSchedules implements PageScheduleRepository {
  readonly rows = new Map<string, Stored>();
  readonly locked: string[] = [];

  private of(market: MarketContext): Stored[] {
    return [...this.rows.values()].filter((row) => row.marketId === market.marketId);
  }

  private static active(row: ScheduleRecord): boolean {
    return (ACTIVE_SCHEDULE_STATES as readonly string[]).includes(row.state);
  }

  findActive(market: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      this.of(market).find((row) => row.pageId === pageId && InMemoryPageSchedules.active(row)) ??
        null,
    );
  }

  activeOf(market: MarketContext, pageIds: readonly Id<'StorefrontPage'>[]) {
    return Promise.resolve(
      this.of(market).filter(
        (row) => pageIds.includes(row.pageId) && InMemoryPageSchedules.active(row),
      ),
    );
  }

  lock(market: MarketContext, id: Id<'StorefrontPageSchedule'>) {
    this.locked.push(id);
    return Promise.resolve(this.of(market).find((row) => row.id === id) ?? null);
  }

  insert(market: MarketContext, schedule: Parameters<PageScheduleRepository['insert']>[1]) {
    if (
      this.of(market).some(
        (row) => row.pageId === schedule.pageId && InMemoryPageSchedules.active(row),
      )
    ) {
      throw new Error('page_schedules_one_active_key');
    }
    this.rows.set(schedule.id, {
      ...schedule,
      marketId: market.marketId,
      state: 'scheduled',
      publishedVersionId: null,
      previousVersionId: null,
      previousSettings: null,
      outcome: null,
      outcomeCode: null,
      ranAt: null,
      finishedAt: null,
      updatedAt: schedule.createdAt,
      updatedBy: schedule.createdBy,
    });
    return Promise.resolve();
  }

  update(
    market: MarketContext,
    id: Id<'StorefrontPageSchedule'>,
    change: Parameters<PageScheduleRepository['update']>[2],
    stamp: ScheduleStamp,
  ) {
    const row = this.of(market).find((stored) => stored.id === id);
    if (row !== undefined) {
      this.rows.set(id, { ...row, ...change, updatedAt: stamp.at, updatedBy: stamp.by });
    }
    return Promise.resolve();
  }

  duePublishes(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.of(market)
        .filter(
          (row) =>
            row.state === 'scheduled' && row.publishAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .sort((a, b) => a.publishAt.epochMilliseconds - b.publishAt.epochMilliseconds)
        .slice(0, limit),
    );
  }

  dueReturns(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.of(market)
        .filter(
          (row) =>
            row.state === 'live' &&
            row.revertAt !== null &&
            row.revertAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .sort((a, b) => a.revertAt!.epochMilliseconds - b.revertAt!.epochMilliseconds)
        .slice(0, limit),
    );
  }
}
