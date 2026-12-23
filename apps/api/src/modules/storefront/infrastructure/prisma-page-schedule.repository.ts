import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PageScheduleRepository,
  ScheduleRecord,
  ScheduleStamp,
} from '../application/ports/page-schedule.repository';
import {
  SCHEDULE_OUTCOMES,
  SCHEDULE_STATES,
  type ScheduledShowcase,
  type ScheduleOutcome,
  type ScheduleState,
} from '../domain/page-schedule';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface ScheduleRow {
  readonly id: string;
  readonly pageId: string;
  readonly state: string;
  readonly sourceVersionId: string;
  readonly sourceVersionNo: number;
  readonly sourceUpdatedAt: Date;
  readonly placements: unknown;
  readonly layout: unknown;
  readonly layoutRevision: number;
  readonly settings: unknown;
  readonly showcases: unknown;
  readonly publishAt: Date;
  readonly revertAt: Date | null;
  readonly timeZone: string;
  readonly publishedVersionId: string | null;
  readonly previousVersionId: string | null;
  readonly previousSettings: unknown;
  readonly outcome: string | null;
  readonly outcomeCode: string | null;
  readonly ranAt: Date | null;
  readonly finishedAt: Date | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string | null;
}

/** The stored showcase list read back; an entry it does not recognise is left out. */
function showcasesOf(stored: unknown): readonly ScheduledShowcase[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry: unknown) => {
    if (entry === null || typeof entry !== 'object') return [];
    const { id, versionId, updatedAt } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || typeof versionId !== 'string' || typeof updatedAt !== 'string') {
      return [];
    }
    try {
      return [{ id, versionId, updatedAt: Temporal.Instant.from(updatedAt) }];
    } catch {
      return [];
    }
  });
}

const toSchedule = (row: ScheduleRow): ScheduleRecord => ({
  id: row.id as Id<'StorefrontPageSchedule'>,
  pageId: row.pageId as Id<'StorefrontPage'>,
  state: (SCHEDULE_STATES as readonly string[]).includes(row.state)
    ? (row.state as ScheduleState)
    : 'failed',
  sourceVersionId: row.sourceVersionId as Id<'StorefrontPageVersion'>,
  sourceVersionNo: row.sourceVersionNo,
  sourceUpdatedAt: toInstant(row.sourceUpdatedAt),
  placements: row.placements,
  layout: row.layout,
  layoutRevision: row.layoutRevision,
  settings: row.settings,
  showcases: showcasesOf(row.showcases),
  publishAt: toInstant(row.publishAt),
  revertAt: maybeInstant(row.revertAt),
  timeZone: row.timeZone,
  publishedVersionId: row.publishedVersionId as Id<'StorefrontPageVersion'> | null,
  previousVersionId: row.previousVersionId as Id<'StorefrontPageVersion'> | null,
  previousSettings: row.previousSettings,
  outcome:
    row.outcome !== null && (SCHEDULE_OUTCOMES as readonly string[]).includes(row.outcome)
      ? (row.outcome as ScheduleOutcome)
      : null,
  outcomeCode: row.outcomeCode,
  ranAt: maybeInstant(row.ranAt),
  finishedAt: maybeInstant(row.finishedAt),
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'> | null,
});

/** `storefront.page_schedules` through the unit's client (page editor PR 4.1). */
export class PrismaPageScheduleRepository implements PageScheduleRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findActive(market: MarketContext, pageId: Id<'StorefrontPage'>) {
    const row = await this.prisma.tx(market).storefrontPageSchedule.findFirst({
      where: { marketId: market.marketId, pageId, state: { in: ['scheduled', 'live'] } },
    });
    return row === null ? null : toSchedule(row);
  }

  async activeOf(market: MarketContext, pageIds: readonly Id<'StorefrontPage'>[]) {
    if (pageIds.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontPageSchedule.findMany({
      where: {
        marketId: market.marketId,
        pageId: { in: [...pageIds] },
        state: { in: ['scheduled', 'live'] },
      },
    });
    return rows.map(toSchedule);
  }

  async lock(market: MarketContext, id: Id<'StorefrontPageSchedule'>) {
    // A same-value update takes the row lock until the unit ends (the guarded client sends no raw
    // SQL); the read after it sees what was committed before the lock was granted.
    const tx = this.prisma.tx(market);
    const first = await tx.storefrontPageSchedule.findFirst({
      where: { marketId: market.marketId, id },
      select: { updatedAt: true },
    });
    if (first === null) return null;
    await tx.storefrontPageSchedule.updateMany({
      where: { marketId: market.marketId, id },
      data: { updatedAt: first.updatedAt },
    });
    const row = await tx.storefrontPageSchedule.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toSchedule(row);
  }

  async insert(market: MarketContext, schedule: Parameters<PageScheduleRepository['insert']>[1]) {
    await this.prisma.tx(market).storefrontPageSchedule.create({
      data: {
        id: schedule.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        pageId: schedule.pageId,
        state: 'scheduled',
        sourceVersionId: schedule.sourceVersionId,
        sourceVersionNo: schedule.sourceVersionNo,
        sourceUpdatedAt: toDate(schedule.sourceUpdatedAt),
        placements: schedule.placements as object,
        ...(schedule.layout ? { layout: schedule.layout } : {}),
        layoutRevision: schedule.layoutRevision,
        ...(schedule.settings ? { settings: schedule.settings } : {}),
        showcases: schedule.showcases.map((one) => ({
          id: one.id,
          versionId: one.versionId,
          updatedAt: one.updatedAt.toString(),
        })),
        publishAt: toDate(schedule.publishAt),
        revertAt: schedule.revertAt === null ? null : toDate(schedule.revertAt),
        timeZone: schedule.timeZone,
        createdAt: toDate(schedule.createdAt),
        createdBy: schedule.createdBy,
        updatedAt: toDate(schedule.createdAt),
        updatedBy: schedule.createdBy,
      },
    });
  }

  async update(
    market: MarketContext,
    id: Id<'StorefrontPageSchedule'>,
    change: Parameters<PageScheduleRepository['update']>[2],
    stamp: ScheduleStamp,
  ) {
    await this.prisma.tx(market).storefrontPageSchedule.updateMany({
      where: { marketId: market.marketId, id },
      data: {
        ...(change.state !== undefined ? { state: change.state } : {}),
        ...(change.publishedVersionId !== undefined
          ? { publishedVersionId: change.publishedVersionId }
          : {}),
        ...(change.previousVersionId !== undefined
          ? { previousVersionId: change.previousVersionId }
          : {}),
        ...(change.previousSettings !== undefined
          ? { previousSettings: change.previousSettings ?? undefined }
          : {}),
        ...(change.outcome !== undefined ? { outcome: change.outcome } : {}),
        ...(change.outcomeCode !== undefined ? { outcomeCode: change.outcomeCode } : {}),
        ...(change.ranAt !== undefined
          ? { ranAt: change.ranAt === null ? null : toDate(change.ranAt) }
          : {}),
        ...(change.finishedAt !== undefined
          ? { finishedAt: change.finishedAt === null ? null : toDate(change.finishedAt) }
          : {}),
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
  }

  async duePublishes(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).storefrontPageSchedule.findMany({
      where: { marketId: market.marketId, state: 'scheduled', publishAt: { lte: toDate(now) } },
      orderBy: [{ publishAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toSchedule);
  }

  async dueReturns(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).storefrontPageSchedule.findMany({
      where: { marketId: market.marketId, state: 'live', revertAt: { lte: toDate(now) } },
      orderBy: [{ revertAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toSchedule);
  }
}
