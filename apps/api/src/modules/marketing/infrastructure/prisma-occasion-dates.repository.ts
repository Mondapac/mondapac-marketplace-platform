import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OccasionDatesRecord,
  OccasionDatesRepository,
} from '../application/ports/occasion-dates.repository';
import { dayFromDate, dayToDate, fromDate, toDate } from './instants';

const toRecord = (row: Prisma.MarketingOccasionDatesGetPayload<object>): OccasionDatesRecord => ({
  id: row.id as Id<'OccasionDates'>,
  key: row.occasionKey,
  year: row.year,
  startsOn: dayFromDate(row.startsOn),
  endsOn: dayFromDate(row.endsOn),
  confirmedAt: fromDate(row.confirmedAt),
  confirmedByAccountId: row.confirmedByAccountId as Id<'Account'>,
});

/** {@link OccasionDatesRepository} on `marketing.occasion_dates`. */
export class PrismaOccasionDatesRepository implements OccasionDatesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ofYears(market: MarketContext, years: readonly number[]) {
    const rows = await this.prisma.tx(market).marketingOccasionDates.findMany({
      where: { marketId: market.marketId, year: { in: [...years] } },
    });
    return rows.map(toRecord);
  }

  async find(market: MarketContext, key: string, year: number) {
    const row = await this.prisma.tx(market).marketingOccasionDates.findFirst({
      where: { marketId: market.marketId, occasionKey: key, year },
    });
    return row === null ? null : toRecord(row);
  }

  async save(market: MarketContext, record: OccasionDatesRecord): Promise<void> {
    const dates = {
      startsOn: dayToDate(record.startsOn),
      endsOn: dayToDate(record.endsOn),
      confirmedAt: toDate(record.confirmedAt),
      confirmedByAccountId: record.confirmedByAccountId,
    };
    const { marketId, tenantId } = market;
    const { key: occasionKey, year } = record;
    await this.prisma.tx(market).marketingOccasionDates.upsert({
      where: { marketId, marketId_occasionKey_year: { marketId, occasionKey, year } },
      create: { ...dates, id: record.id, marketId, tenantId, occasionKey, year },
      update: dates,
    });
  }
}
