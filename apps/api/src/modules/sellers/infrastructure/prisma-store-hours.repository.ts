import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  StoredStoreHours,
  StoreHoursRepository,
} from '../application/ports/store-hours.repository';
import type { StoreHours } from '../domain/store-hours';

const MAX_IDS = 100;

/** A `date` column as Prisma reads and writes it: that date at midnight UTC. */
const toColumn = (date: Temporal.PlainDate): Date => new Date(`${date.toString()}T00:00:00Z`);
const fromColumn = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

/** {@link StoreHoursRepository} on `sellers.store_hours` and the three tables under it. */
export class PrismaStoreHoursRepository implements StoreHoursRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findMany(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.PlainDate,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredStoreHours>> {
    if (sellerIds.length > MAX_IDS) throw new RangeError('storeHours.findMany: at most 100 ids');
    const period = { startMinute: true, lengthMinutes: true } as const;
    const rows = await this.prisma.tx(market).sellersStoreHours.findMany({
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
            label: true,
            periods: { select: period, orderBy: { startMinute: 'asc' } },
          },
          orderBy: { localDate: 'asc' },
        },
      },
    });
    return new Map(
      rows.map((row) => [
        row.sellerId as Id<'Seller'>,
        {
          version: row.version,
          hoursVersion: row.hoursVersion,
          week: row.periods.length === 0 ? null : row.periods,
          specialDays: row.specialDays.map(({ localDate, label, periods }) => ({
            date: fromColumn(localDate),
            label,
            periods,
          })),
        },
      ]),
    );
  }

  async claim(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: {
      readonly expectedVersion: number;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<boolean> {
    const table = this.prisma.tx(market).sellersStoreHours;
    const stamp = {
      updatedAt: new Date(change.at.epochMilliseconds),
      updatedByAccountId: change.by,
    };
    if (change.expectedVersion === 0) {
      const { marketId, tenantId } = market;
      await table.createMany({
        data: [{ marketId, tenantId, sellerId, version: 0, hoursVersion: 0, ...stamp }],
        // Two first saves at once: the later one waits here, then finds a newer version below.
        skipDuplicates: true,
      });
    }
    const { count } = await table.updateMany({
      where: { marketId: market.marketId, sellerId, hoursVersion: change.expectedVersion },
      data: { version: { increment: 1 }, hoursVersion: { increment: 1 }, ...stamp },
    });
    return count === 1;
  }

  async replace(market: MarketContext, sellerId: Id<'Seller'>, hours: StoreHours): Promise<void> {
    const tx = this.prisma.tx(market);
    const key = { marketId: market.marketId, sellerId };
    const own = { ...key, tenantId: market.tenantId };
    await tx.sellersStoreSpecialDayPeriod.deleteMany({ where: key });
    await tx.sellersStoreSpecialDay.deleteMany({ where: key });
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
}
