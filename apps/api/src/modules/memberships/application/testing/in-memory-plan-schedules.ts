import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PlanSchedulesRepository, ScheduleRecord } from '../ports/plan-schedules.repository';

/** {@link PlanSchedulesRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryPlanSchedules implements PlanSchedulesRepository {
  readonly rows: (ScheduleRecord & { readonly marketId: string })[] = [];

  private open(market: MarketContext) {
    return this.rows.filter((row) => row.marketId === market.marketId && row.state !== 'closed');
  }

  openOf(market: MarketContext, planIds: readonly Id<'MembershipPlan'>[]) {
    return Promise.resolve(this.open(market).filter((row) => planIds.includes(row.planId)));
  }

  due(market: MarketContext, now: Temporal.Instant, limit: number) {
    const passed = (at: Temporal.Instant | null) =>
      at !== null && Temporal.Instant.compare(at, now) <= 0;
    return Promise.resolve(
      this.open(market)
        .filter((row) => passed(row.state === 'scheduled' ? row.startsAt : row.endsAt))
        .slice(0, limit),
    );
  }

  find(market: MarketContext, id: Id<'MembershipPlanSchedule'>) {
    return Promise.resolve(
      this.rows.find((row) => row.marketId === market.marketId && row.id === id) ?? null,
    );
  }

  add(market: MarketContext, record: ScheduleRecord) {
    const taken = this.open(market).some((row) => row.planId === record.planId);
    if (!taken) this.rows.push({ ...record, marketId: market.marketId });
    return Promise.resolve(!taken);
  }

  move(market: MarketContext, record: ScheduleRecord, expected: number) {
    const index = this.rows.findIndex(
      (row) => row.marketId === market.marketId && row.id === record.id && row.version === expected,
    );
    if (index === -1) return Promise.resolve(false);
    this.rows[index] = { ...record, marketId: market.marketId };
    return Promise.resolve(true);
  }
}
