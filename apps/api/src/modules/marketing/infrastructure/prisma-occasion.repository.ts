import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OccasionRecord, OccasionRepository } from '../application/ports/occasion.repository';
import { fromDate, toDate } from './instants';

const toRecord = (row: Prisma.MarketingOccasionGetPayload<object>): OccasionRecord => ({
  id: row.id as Id<'Occasion'>,
  key: row.occasionKey,
  name: row.name,
  when: row.usually,
  categories: row.categories,
  leadWeeks: row.leadWeeks,
  ...(row.overBy === null ? {} : { overBy: row.overBy }),
  suggestedText: row.suggestedText,
  shown: row.shown,
  removed: row.removedAt !== null,
  version: row.version,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

/** {@link OccasionRepository} on `marketing.occasions`. */
export class PrismaOccasionRepository implements OccasionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async all(market: MarketContext): Promise<readonly OccasionRecord[]> {
    const rows = await this.prisma.tx(market).marketingOccasion.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toRecord);
  }

  async save(market: MarketContext, record: OccasionRecord): Promise<boolean> {
    const { marketId, tenantId } = market;
    const occasions = this.prisma.tx(market).marketingOccasion;
    const data = {
      name: record.name,
      usually: record.when,
      categories: [...record.categories],
      leadWeeks: record.leadWeeks,
      overBy: record.overBy ?? null,
      suggestedText: record.suggestedText,
      shown: record.shown,
      // A removed occasion never changes again, so its last change is the removal.
      removedAt: record.removed ? toDate(record.updatedAt) : null,
      version: record.version,
      updatedAt: toDate(record.updatedAt),
    };
    const { count } =
      record.version === 1
        ? // ON CONFLICT DO NOTHING: another admin's row with the key is counted, not an aborted unit.
          await occasions.createMany({
            data: {
              ...data,
              id: record.id,
              marketId,
              tenantId,
              occasionKey: record.key,
              createdByAccountId: record.createdByAccountId,
              createdAt: toDate(record.createdAt),
            },
            skipDuplicates: true,
          })
        : await occasions.updateMany({
            where: { marketId, occasionKey: record.key, version: record.version - 1 },
            data,
          });
    return count === 1;
  }

  async campaignCounts(market: MarketContext): Promise<ReadonlyMap<string, number>> {
    const groups = await this.prisma.tx(market).marketingCampaign.groupBy({
      by: ['occasionKey'],
      where: { marketId: market.marketId, occasionKey: { not: null } },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.occasionKey ?? '', group._count._all]));
  }
}
