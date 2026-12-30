import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CommissionPayoutsCategoryDifferenceVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CategoryDifferenceRepository } from '../application/ports/category-difference.repository';
import {
  isDifferenceBps,
  type CategoryDifferences,
  type CategoryDifferenceVersion,
} from '../domain/category-difference';
import type { DatedValue } from '../domain/market-commission';

type Row = CommissionPayoutsCategoryDifferenceVersion;
type VersionId = Id<'CategoryDifferenceVersion'>;

const damaged = (): Error => new Error('commission-payouts.category-difference-invalid');
const toInstant = (at: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime());
const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

const differenceOf = ({ differenceBps }: Pick<Row, 'differenceBps'>): number | null => {
  if (differenceBps !== null && !isDifferenceBps(differenceBps)) throw damaged();
  return differenceBps;
};

const decidedOf = (row: Row): CategoryDifferenceVersion['decided'] => {
  const { startsAt, supersedesId, categoryPath, effectBeforeBps, effectAfterBps } = row;
  const { noticeHours, scheduledBy, reason } = row;
  if (startsAt === null) return null;
  if (
    supersedesId === null ||
    categoryPath === null ||
    effectBeforeBps === null ||
    effectAfterBps === null ||
    noticeHours === null ||
    scheduledBy === null ||
    reason === null
  ) {
    throw damaged();
  }
  return {
    startsAt: toInstant(startsAt),
    supersedesId: supersedesId as VersionId,
    ...{ categoryPath, beforeBps: effectBeforeBps, afterBps: effectAfterBps, noticeHours, reason },
    by: scheduledBy as Id<'Account'>,
  };
};

const toVersion = (row: Row): CategoryDifferenceVersion => {
  const { cancelledAt, cancelledBy, cancelReason } = row;
  return {
    id: row.id as VersionId,
    categoryId: row.categoryId as Id<'Category'>,
    differenceBps: differenceOf(row),
    decided: decidedOf(row),
    createdAt: toInstant(row.createdAt),
    cancelled:
      cancelledAt === null || cancelledBy === null || cancelReason === null
        ? null
        : { at: toInstant(cancelledAt), by: cancelledBy as Id<'Account'>, reason: cancelReason },
  };
};

/** The light read of every commission: the uncancelled numbers and their starts, by category. */
export async function readCategoryDifferences(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
): Promise<CategoryDifferences> {
  const rows = await tx.commissionPayoutsCategoryDifferenceVersion.findMany({
    where: { marketId: market.marketId, cancelledAt: null },
    select: { categoryId: true, differenceBps: true, startsAt: true, createdAt: true },
  });
  const found = new Map<Id<'Category'>, DatedValue<number | null>[]>();
  for (const row of rows) {
    const id = row.categoryId as Id<'Category'>;
    const versions = found.get(id) ?? [];
    versions.push({
      startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
      value: differenceOf(row),
      decidedAt: toInstant(row.createdAt),
    });
    found.set(id, versions);
  }
  return found;
}

/** {@link CategoryDifferenceRepository} on `commission_payouts.category_difference_versions`. */
export class PrismaCategoryDifferenceRepository implements CategoryDifferenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lock(market: MarketContext) {
    await this.prisma.namedQuery(market, 'commission-payouts.lock-category-differences', {});
  }

  async live(market: MarketContext) {
    const rows = await this.#versions(market).findMany({
      where: { marketId: market.marketId, cancelledAt: null },
    });
    return rows.map(toVersion);
  }

  async history(market: MarketContext, limit: number) {
    const rows = await this.#versions(market).findMany({
      where: { marketId: market.marketId, startsAt: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toVersion);
  }

  async find(market: MarketContext, id: VersionId) {
    const row = await this.#versions(market).findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toVersion(row);
  }

  async add(market: MarketContext, versions: readonly CategoryDifferenceVersion[]) {
    // One statement for each: the guard of the second reads the first.
    for (const { id, categoryId, differenceBps, decided, createdAt } of versions) {
      await this.#versions(market).create({
        data: {
          ...{ id, categoryId, differenceBps },
          marketId: market.marketId,
          tenantId: market.tenantId,
          createdAt: toDate(createdAt),
          ...(decided === null
            ? {}
            : {
                startsAt: toDate(decided.startsAt),
                supersedesId: decided.supersedesId,
                categoryPath: decided.categoryPath,
                effectBeforeBps: decided.beforeBps,
                effectAfterBps: decided.afterBps,
                noticeHours: decided.noticeHours,
                scheduledBy: decided.by,
                reason: decided.reason,
              }),
        },
      });
    }
  }

  async cancel(
    market: MarketContext,
    id: VersionId,
    { at, by, reason }: NonNullable<CategoryDifferenceVersion['cancelled']>,
  ) {
    const { count } = await this.#versions(market).updateMany({
      where: { marketId: market.marketId, id, cancelledAt: null },
      data: { cancelledAt: toDate(at), cancelledBy: by, cancelReason: reason },
    });
    return count === 1;
  }

  async recent(market: MarketContext, since: Temporal.Instant) {
    // A version is cancelled before its start, so one that starts after `since` covers both cases.
    const rows = await this.#versions(market).findMany({
      where: { marketId: market.marketId, startsAt: { gt: toDate(since) } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toVersion);
  }

  async startedUnrecorded(market: MarketContext, now: Temporal.Instant) {
    const rows = await this.#versions(market).findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        startsAt: { lte: toDate(now) },
        start: { is: null },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toVersion);
  }

  async recordStart(market: MarketContext, id: VersionId, at: Temporal.Instant) {
    const { count } = await this.prisma
      .tx(market)
      .commissionPayoutsCategoryDifferenceStart.createMany({
        data: [
          {
            versionId: id,
            marketId: market.marketId,
            tenantId: market.tenantId,
            recordedAt: toDate(at),
          },
        ],
        skipDuplicates: true,
      });
    return count === 1;
  }

  #versions(market: MarketContext) {
    return this.prisma.tx(market).commissionPayoutsCategoryDifferenceVersion;
  }
}
