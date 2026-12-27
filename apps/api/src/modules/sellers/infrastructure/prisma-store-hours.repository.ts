import { Logger } from '@nestjs/common';
import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  NewStoreStatus,
  StoredOpenStatus,
  StoredStoreHours,
  StoreHoursStamp,
  StoreHoursRepository,
} from '../application/ports/store-hours.repository';
import type { StoreBreakHistory } from '../domain/selling-spans';
import type { StoreHours } from '../domain/store-hours';
import type { SpecialDay, WeeklyPeriod } from '../domain/store-schedule';
import type { PastPause } from '../domain/store-pauses';
import type { PauseReason, StoredClosedDays, StoredShortStatus } from '../domain/store-status';

const MAX_IDS = 100;
/** How often one read is tried when a save commits in the middle of it. */
const READ_ATTEMPTS = 3;
/** The longest pause any Market can allow (the setting's upper bound). */
const LONGEST_PAUSE_HOURS = 7 * 24;
/**
 * The most pauses and closings since a date that are loaded of one store. Buyers' pages ask for them,
 * and a seller can write them at will.
 */
export const MAX_STORE_BREAKS = 200;

/** A `date` column as Prisma reads and writes it: that date at midnight UTC. */
const toColumn = (date: Temporal.PlainDate): Date => new Date(`${date.toString()}T00:00:00Z`);
const fromColumn = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));
const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface StatusRow {
  readonly id: string;
  readonly kind: string;
  readonly startsAt: Date | null;
  readonly until: Date | null;
  readonly extraMinutes: number | null;
  readonly firstDate: Date | null;
  readonly lastDate: Date | null;
  readonly reason: string | null;
  readonly message: string | null;
}

const STATUS_COLUMNS = {
  id: true,
  kind: true,
  startsAt: true,
  until: true,
  extraMinutes: true,
  firstDate: true,
  lastDate: true,
  reason: true,
  message: true,
} as const;

/** The open rows by group; the CHECK holds which columns a kind fills, the indexes one of each. */
function shortOf(rows: readonly StatusRow[]): StoredShortStatus | null {
  const row = rows.find(({ kind }) => kind !== 'closed');
  if (row === undefined) return null;
  const span = {
    id: row.id as Id<'StoreStatusPeriod'>,
    startsAt: toInstant(row.startsAt!),
    until: toInstant(row.until!),
  };
  return row.kind === 'busy'
    ? { kind: 'busy', ...span, extraMinutes: row.extraMinutes!, reason: null }
    : { kind: 'paused', ...span, reason: row.reason as PauseReason };
}
function closedOf(rows: readonly StatusRow[]): StoredClosedDays | null {
  const row = rows.find(({ kind }) => kind === 'closed');
  return row === undefined
    ? null
    : {
        id: row.id as Id<'StoreStatusPeriod'>,
        firstDate: fromColumn(row.firstDate!),
        lastDate: fromColumn(row.lastDate!),
        startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
        message: row.message,
      };
}

interface HoursRow {
  readonly version: number;
  readonly hoursVersion: number;
  readonly periods: readonly WeeklyPeriod[];
  readonly specialDays: readonly {
    readonly localDate: Date;
    readonly label: string | null;
    readonly periods: SpecialDay['periods'];
  }[];
  readonly statusPeriods: readonly StatusRow[];
}

const storedOf = (row: HoursRow): StoredStoreHours => ({
  version: row.version,
  hoursVersion: row.hoursVersion,
  week: row.periods.length === 0 ? null : row.periods,
  specialDays: row.specialDays.map(({ localDate, label, periods }) => ({
    date: fromColumn(localDate),
    label,
    periods,
  })),
  shortStatus: shortOf(row.statusPeriods),
  closedDays: closedOf(row.statusPeriods),
});

/** {@link StoreHoursRepository} on `sellers.store_hours` and the three tables under it. */
export class PrismaStoreHoursRepository implements StoreHoursRepository {
  readonly #logger = new Logger('StoreHoursRepository');

  constructor(private readonly prisma: PrismaService) {}

  async findMany(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.PlainDate,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredStoreHours | 'unreadable'>> {
    if (sellerIds.length > MAX_IDS) throw new RangeError('storeHours.findMany: at most 100 ids');
    // One read is several statements, so a save that commits between them can show a special day of
    // the old hours without its periods. That day must never pass for a closed one: read those
    // stores again. One that still does not agree is damaged, and says so for itself alone.
    const found = new Map<Id<'Seller'>, StoredStoreHours | 'unreadable'>();
    let asked = sellerIds;
    for (let attempt = 1; attempt <= READ_ATTEMPTS && asked.length > 0; attempt += 1) {
      const torn: Id<'Seller'>[] = [];
      for (const row of await this.readRows(market, asked, from)) {
        const sellerId = row.sellerId as Id<'Seller'>;
        const agrees = row.specialDays.every((day) => day.closed === (day.periods.length === 0));
        if (agrees) found.set(sellerId, storedOf(row));
        else torn.push(sellerId);
      }
      asked = torn;
    }
    for (const sellerId of asked) {
      found.set(sellerId, 'unreadable');
      this.#logger.error({
        msg: 'sellers.store-hours.damaged',
        marketId: market.marketId,
        sellerId,
      });
    }
    return found;
  }

  private readRows(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.PlainDate,
  ) {
    const period = { startMinute: true, lengthMinutes: true } as const;
    return this.prisma.tx(market).sellersStoreHours.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
      select: {
        sellerId: true,
        version: true,
        hoursVersion: true,
        periods: {
          select: { startDay: true, ...period },
          orderBy: [{ startDay: 'asc' }, { startMinute: 'asc' }],
        },
        specialDays: {
          where: { localDate: { gte: toColumn(from) } },
          select: {
            localDate: true,
            closed: true,
            label: true,
            periods: { select: period, orderBy: { startMinute: 'asc' } },
          },
          orderBy: { localDate: 'asc' },
        },
        statusPeriods: { where: { endedAt: null }, select: STATUS_COLUMNS },
      },
    });
  }

  async openStatuses(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredOpenStatus>> {
    if (sellerIds.length === 0) return new Map();
    if (sellerIds.length > MAX_IDS)
      throw new RangeError('storeHours.openStatuses: at most 100 ids');
    const rows = await this.prisma.tx(market).sellersStoreStatusPeriod.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        endedAt: null,
        // Every kind, said so that the two partial indexes of the open rows fit.
        OR: [{ kind: 'closed' }, { kind: { not: 'closed' } }],
      },
      select: { sellerId: true, ...STATUS_COLUMNS },
    });
    const own = new Map<Id<'Seller'>, StatusRow[]>();
    for (const { sellerId, ...row } of rows) {
      const id = sellerId as Id<'Seller'>;
      own.set(id, [...(own.get(id) ?? []), row]);
    }
    return new Map(
      [...own].map(([id, open]) => [
        id,
        { shortStatus: shortOf(open), closedDays: closedOf(open) },
      ]),
    );
  }

  async pausesSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    limit: number,
  ): Promise<readonly PastPause[]> {
    const rows = await this.prisma.tx(market).sellersStoreStatusPeriod.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        kind: 'paused',
        // A pause starts when it is made; this bound is the one the index can use.
        createdAt: { gt: toDate(from.subtract({ hours: LONGEST_PAUSE_HOURS })) },
        until: { gt: toDate(from) },
        OR: [{ endedAt: null }, { endedAt: { gt: toDate(from) } }],
      },
      select: { startsAt: true, until: true, endedAt: true, reason: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(({ startsAt, until, endedAt, reason }) => ({
      startsAt: toInstant(startsAt!),
      until: toInstant(until!),
      endedAt: endedAt === null ? null : toInstant(endedAt),
      reason: reason as PauseReason,
    }));
  }

  async breaksSince(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoreBreakHistory | 'too-many'>> {
    if (sellerIds.length === 0) return new Map();
    if (sellerIds.length > MAX_IDS) throw new RangeError('storeHours.breaksSince: at most 100 ids');
    const tx = this.prisma.tx(market);
    // The date before the one in UTC is reached by no zone after `from`.
    const firstDate = toColumn(from.toZonedDateTimeISO('UTC').toPlainDate().subtract({ days: 1 }));
    const own = { marketId: market.marketId, sellerId: { in: [...sellerIds] } };
    const stopping = {
      ...own,
      AND: [
        { OR: [{ endedAt: null }, { endedAt: { gt: toDate(from) } }] },
        {
          OR: [
            // Each kind with the bound its index can use.
            {
              kind: 'paused',
              createdAt: { gt: toDate(from.subtract({ hours: LONGEST_PAUSE_HOURS })) },
              until: { gt: toDate(from) },
            },
            { kind: 'closed', lastDate: { gte: firstDate } },
          ],
        },
      ],
    };
    const busy = (
      await tx.sellersStoreStatusPeriod.groupBy({
        by: ['sellerId'],
        where: stopping,
        having: { id: { _count: { gt: MAX_STORE_BREAKS } } },
      })
    ).map(({ sellerId }) => sellerId as Id<'Seller'>);
    const periods = await tx.sellersStoreStatusPeriod.findMany({
      where: { ...stopping, NOT: { sellerId: { in: busy } } },
      select: {
        sellerId: true,
        kind: true,
        startsAt: true,
        until: true,
        firstDate: true,
        lastDate: true,
        endedAt: true,
      },
    });
    // One row a date at most, so the window bounds them.
    const days = await tx.sellersStoreSpecialDay.findMany({
      where: { ...own, closed: true, localDate: { gte: firstDate } },
      select: { sellerId: true, localDate: true },
    });
    const found = new Map<Id<'Seller'>, StoreBreakHistory | 'too-many'>();
    for (const sellerId of new Set([...periods, ...days].map((row) => row.sellerId))) {
      const mine = periods.filter((row) => row.sellerId === sellerId);
      const endedAt = (row: { readonly endedAt: Date | null }) =>
        row.endedAt === null ? null : toInstant(row.endedAt);
      found.set(sellerId as Id<'Seller'>, {
        pauses: mine
          .filter(({ kind }) => kind === 'paused')
          .map((row) => ({
            startsAt: toInstant(row.startsAt!),
            until: toInstant(row.until!),
            endedAt: endedAt(row),
          })),
        closings: mine
          .filter(({ kind }) => kind === 'closed')
          .map((row) => ({
            firstDate: fromColumn(row.firstDate!),
            lastDate: fromColumn(row.lastDate!),
            startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
            endedAt: endedAt(row),
          })),
        closedDates: days
          .filter((row) => row.sellerId === sellerId)
          .map(({ localDate }) => fromColumn(localDate)),
      });
    }
    for (const sellerId of busy) found.set(sellerId, 'too-many');
    return found;
  }

  async claim(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: StoreHoursStamp & { readonly expectedVersion: number },
  ): Promise<boolean> {
    if (change.expectedVersion === 0) await this.ensureRow(market, sellerId, change);
    const { count } = await this.prisma.tx(market).sellersStoreHours.updateMany({
      where: { marketId: market.marketId, sellerId, hoursVersion: change.expectedVersion },
      data: {
        version: { increment: 1 },
        hoursVersion: { increment: 1 },
        updatedAt: toDate(change.at),
        updatedByAccountId: change.by,
      },
    });
    return count === 1;
  }

  async replace(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    hours: StoreHours,
    from: Temporal.PlainDate,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const key = { marketId: market.marketId, sellerId };
    const own = { ...key, tenantId: market.tenantId };
    const upcoming = { ...key, localDate: { gte: toColumn(from) } };
    await tx.sellersStoreSpecialDayPeriod.deleteMany({ where: upcoming });
    await tx.sellersStoreSpecialDay.deleteMany({ where: upcoming });
    await tx.sellersStoreHoursPeriod.deleteMany({ where: key });
    const periods = (hours.week ?? []).map(({ startDay, startMinute, lengthMinutes }) => ({
      ...own,
      startDay,
      startMinute,
      lengthMinutes,
    }));
    const days = hours.specialDays.map(({ date, label, periods: open }) => ({
      ...own,
      localDate: toColumn(date),
      closed: open.length === 0,
      label,
    }));
    const dayPeriods = hours.specialDays.flatMap(({ date, periods: open }) =>
      open.map(({ startMinute, lengthMinutes }) => ({
        ...own,
        localDate: toColumn(date),
        startMinute,
        lengthMinutes,
      })),
    );
    // The Market guard refuses a write without a row.
    if (periods.length > 0) await tx.sellersStoreHoursPeriod.createMany({ data: periods });
    if (days.length > 0) await tx.sellersStoreSpecialDay.createMany({ data: days });
    if (dayPeriods.length > 0) {
      await tx.sellersStoreSpecialDayPeriod.createMany({ data: dayPeriods });
    }
  }

  async claimStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    stamp: StoreHoursStamp,
  ): Promise<void> {
    await this.ensureRow(market, sellerId, stamp);
    await this.prisma.tx(market).sellersStoreHours.updateMany({
      where: { marketId: market.marketId, sellerId },
      data: {
        version: { increment: 1 },
        updatedAt: toDate(stamp.at),
        updatedByAccountId: stamp.by,
      },
    });
  }

  async addStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    status: NewStoreStatus,
    stamp: StoreHoursStamp,
  ): Promise<void> {
    await this.prisma.tx(market).sellersStoreStatusPeriod.create({
      data: {
        id: status.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId,
        kind: status.kind,
        startsAt: status.startsAt === null ? null : toDate(status.startsAt),
        ...(status.kind === 'closed'
          ? {
              firstDate: toColumn(status.firstDate),
              lastDate: toColumn(status.lastDate),
              message: status.message,
            }
          : { until: toDate(status.until) }),
        ...(status.kind === 'busy' ? { extraMinutes: status.extraMinutes } : {}),
        ...(status.kind === 'paused' ? { reason: status.reason } : {}),
        createdAt: toDate(stamp.at),
        createdByAccountId: stamp.by,
      },
    });
  }

  async endStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'StoreStatusPeriod'>,
    end: { readonly at: Temporal.Instant; readonly by: Id<'Account'> | null },
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersStoreStatusPeriod.updateMany({
      where: { marketId: market.marketId, sellerId, id, endedAt: null },
      data: { endedAt: toDate(end.at), endedByAccountId: end.by },
    });
    return count === 1;
  }

  /** The store's row, so that there is one to lock; two at once: the later one waits here. */
  private async ensureRow(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    stamp: StoreHoursStamp,
  ): Promise<void> {
    await this.prisma.tx(market).sellersStoreHours.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId,
          version: 0,
          hoursVersion: 0,
          updatedAt: toDate(stamp.at),
          updatedByAccountId: stamp.by,
        },
      ],
      skipDuplicates: true,
    });
  }
}
