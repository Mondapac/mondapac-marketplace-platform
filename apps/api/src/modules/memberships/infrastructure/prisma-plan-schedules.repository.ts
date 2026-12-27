import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PlanSchedulesRepository,
  ScheduleRecord,
} from '../application/ports/plan-schedules.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const recordOf = (row: Prisma.MembershipsPlanScheduleGetPayload<object>): ScheduleRecord => ({
  id: row.id as Id<'MembershipPlanSchedule'>,
  planId: row.planId as Id<'MembershipPlan'>,
  planVersionId: row.planVersionId as Id<'MembershipPlanVersion'>,
  baseNumber: row.baseNumber,
  startsAt: toInstant(row.startsAt),
  endsAt: row.endsAt === null ? null : toInstant(row.endsAt),
  reason: row.reason,
  appliesToMembers: row.appliesToMembers,
  noticeDays: row.noticeDays,
  state: row.state as ScheduleRecord['state'],
  outcome: row.outcome as ScheduleRecord['outcome'],
  publishedNumber: row.publishedNumber,
  version: row.version,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'>,
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedByAccountId as Id<'Account'> | null,
});

/** The partial index `plan_schedules_one_open_idx` is on this condition. */
const OPEN = { state: { not: 'closed' } } as const;

/** {@link PlanSchedulesRepository} on `memberships.plan_schedules`. */
export class PrismaPlanSchedulesRepository implements PlanSchedulesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async openOf(market: MarketContext, planIds: readonly Id<'MembershipPlan'>[]) {
    if (planIds.length === 0) return [];
    const rows = await this.prisma.tx(market).membershipsPlanSchedule.findMany({
      where: { marketId: market.marketId, planId: { in: [...planIds] }, ...OPEN },
    });
    return rows.map(recordOf);
  }

  async due(market: MarketContext, now: Temporal.Instant, limit: number) {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).membershipsPlanSchedule.findMany({
      where: {
        marketId: market.marketId,
        ...OPEN,
        OR: [
          { state: 'scheduled', startsAt: { lte: at } },
          { state: 'live', endsAt: { lte: at } },
        ],
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(recordOf);
  }

  async find(market: MarketContext, id: Id<'MembershipPlanSchedule'>) {
    const row = await this.prisma
      .tx(market)
      .membershipsPlanSchedule.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : recordOf(row);
  }

  async add(market: MarketContext, record: ScheduleRecord): Promise<boolean> {
    const inserted = await this.prisma.tx(market).membershipsPlanSchedule.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          planId: record.planId,
          planVersionId: record.planVersionId,
          baseNumber: record.baseNumber,
          startsAt: toDate(record.startsAt),
          endsAt: record.endsAt === null ? null : toDate(record.endsAt),
          reason: record.reason,
          appliesToMembers: record.appliesToMembers,
          noticeDays: record.noticeDays,
          state: record.state,
          outcome: record.outcome,
          publishedNumber: record.publishedNumber,
          version: record.version,
          createdAt: toDate(record.createdAt),
          createdByAccountId: record.createdBy,
          updatedAt: toDate(record.updatedAt),
          updatedByAccountId: record.updatedBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async move(market: MarketContext, record: ScheduleRecord, expected: number): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsPlanSchedule.updateMany({
      where: { marketId: market.marketId, id: record.id, version: expected },
      data: {
        state: record.state,
        outcome: record.outcome,
        publishedNumber: record.publishedNumber,
        version: record.version,
        updatedAt: toDate(record.updatedAt),
        updatedByAccountId: record.updatedBy,
      },
    });
    return updated.count === 1;
  }
}
