import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import { instantRangeWhere } from '../../../platform/list-query';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { ACTIVE_ACTIVITIES_CAP } from '../application/ports/business-activity.reader';
import type {
  BusinessActivityListPage,
  BusinessActivityListQuery,
  BusinessActivityPageFilter,
  BusinessActivityPageQuery,
  BusinessActivityReader,
} from '../application/ports/business-activity.reader';
import type { BusinessActivityState, BusinessActivityStatus } from '../domain/business-activity';
import type {
  ActivityRevisionAction,
  ActivityRevisionRecord,
} from '../domain/business-activity-revision';
import { likeLiteral } from './like-literal';
import {
  ACTIVITY_INCLUDE,
  activityStateOf,
  checklistOf,
} from './prisma-business-activity.repository';

function activityFilters(
  filter: BusinessActivityPageFilter,
): Prisma.CatalogBusinessActivityWhereInput[] {
  const filters: Prisma.CatalogBusinessActivityWhereInput[] = [];
  if (filter.status !== null) filters.push({ status: filter.status });
  const created = instantRangeWhere({
    from: filter.createdFrom ?? null,
    to: filter.createdTo ?? null,
  });
  if (created !== undefined) filters.push({ createdAt: created });
  if (filter.categoryId != null) {
    filters.push({ categories: { some: { categoryId: filter.categoryId } } });
  }
  if (filter.onlyWithoutCategories === true) filters.push({ categories: { none: {} } });
  if (filter.search !== null) {
    const typed = likeLiteral(filter.search);
    filters.push({
      OR: [
        { code: { contains: typed.toLowerCase() } },
        { names: { some: { name: { contains: typed, mode: 'insensitive' } } } },
      ],
    });
  }
  return filters;
}

/** {@link BusinessActivityReader} on the business-activity tables; every statement carries the Market. */
export class PrismaBusinessActivityReader implements BusinessActivityReader {
  constructor(private readonly prisma: PrismaService) {}

  async activeIds(
    market: MarketContext,
    ids: readonly Id<'BusinessActivity'>[],
  ): Promise<ReadonlySet<Id<'BusinessActivity'>>> {
    const rows = await this.prisma.tx(market).catalogBusinessActivity.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] }, status: 'active' },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id as Id<'BusinessActivity'>));
  }

  async byIds(
    market: MarketContext,
    ids: readonly Id<'BusinessActivity'>[],
  ): Promise<readonly BusinessActivityState[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogBusinessActivity.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      include: ACTIVITY_INCLUDE,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
    });
    return rows.map(activityStateOf);
  }

  async publishedProductCount(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<number> {
    if (categoryIds.length === 0) return 0;
    return this.prisma.tx(market).catalogProduct.count({
      where: {
        marketId: market.marketId,
        status: 'published',
        publishedRevision: { categories: { some: { categoryId: { in: [...categoryIds] } } } },
      },
    });
  }

  async publishedProductReach(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
    unless: readonly Id<'Category'>[] = [],
  ): Promise<{ readonly all: number; readonly platform: number }> {
    if (categoryIds.length === 0) return { all: 0, platform: 0 };
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['scope'],
      where: {
        marketId: market.marketId,
        status: 'published',
        publishedRevision: { categories: { some: { categoryId: { in: [...categoryIds] } } } },
        ...(unless.length === 0
          ? {}
          : {
              NOT: {
                publishedRevision: { categories: { some: { categoryId: { in: [...unless] } } } },
              },
            }),
      },
      _count: { _all: true },
    });
    let all = 0;
    let platform = 0;
    for (const row of rows) {
      all += row._count._all;
      if (row.scope === 'PLATFORM') platform += row._count._all;
    }
    return { all, platform };
  }

  async revisions(
    market: MarketContext,
    activityId: Id<'BusinessActivity'>,
    beforeNo: number | null,
    limit: number,
  ): Promise<readonly ActivityRevisionRecord[]> {
    const rows = await this.prisma.tx(market).catalogBusinessActivityRevision.findMany({
      where: {
        marketId: market.marketId,
        activityId,
        ...(beforeNo === null ? {} : { revisionNo: { lt: beforeNo } }),
      },
      orderBy: { revisionNo: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'BusinessActivityRevision'>,
      activityId: row.activityId as Id<'BusinessActivity'>,
      revisionNo: row.revisionNo,
      action: row.action as ActivityRevisionAction,
      code: row.code,
      status: row.status as BusinessActivityStatus,
      description: row.description,
      names: Object.entries(row.names as Record<string, string>)
        .map(([locale, name]) => ({ locale, name }))
        .sort((a, b) => (a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0)),
      categoryIds: row.categoryIds as Id<'Category'>[],
      reviewChecklist: checklistOf(row.reviewChecklist),
      reason: row.reason,
      authorAccountId: row.authorAccountId as Id<'Account'> | null,
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    }));
  }

  async listActive(market: MarketContext): Promise<readonly BusinessActivityState[]> {
    const rows = await this.prisma.tx(market).catalogBusinessActivity.findMany({
      where: { marketId: market.marketId, status: 'active' },
      include: ACTIVITY_INCLUDE,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: ACTIVE_ACTIVITIES_CAP,
    });
    return rows.map(activityStateOf);
  }

  async page(
    market: MarketContext,
    query: BusinessActivityPageQuery,
  ): Promise<readonly BusinessActivityState[]> {
    const field = {
      code: 'code',
      status: 'status',
      created: 'createdAt',
      updated: 'updatedAt',
      sellers: 'code',
    }[query.sort] as 'code' | 'status' | 'createdAt' | 'updatedAt';
    const rows = await this.prisma.tx(market).catalogBusinessActivity.findMany({
      where: { marketId: market.marketId, AND: activityFilters(query) },
      include: ACTIVITY_INCLUDE,
      orderBy: [{ [field]: query.direction }, { id: query.direction }],
      skip: query.offset,
      take: query.limit,
    });
    return rows.map(activityStateOf);
  }

  async count(market: MarketContext, filter: BusinessActivityPageFilter): Promise<number> {
    return this.prisma.tx(market).catalogBusinessActivity.count({
      where: { marketId: market.marketId, AND: activityFilters(filter) },
    });
  }

  async list(
    market: MarketContext,
    query: BusinessActivityListQuery,
  ): Promise<BusinessActivityListPage> {
    const tx = this.prisma.tx(market);
    const filters = activityFilters(query);
    if (query.afterId !== null) {
      // Keyset by (code, id): the page starts after the row the cursor names.
      const cursor = await tx.catalogBusinessActivity.findFirst({
        where: { marketId: market.marketId, id: query.afterId },
        select: { code: true },
      });
      if (cursor === null) return { items: [], nextAfterId: null };
      filters.push({
        OR: [{ code: { gt: cursor.code } }, { code: cursor.code, id: { gt: query.afterId } }],
      });
    }
    const rows = await tx.catalogBusinessActivity.findMany({
      where: { marketId: market.marketId, AND: filters },
      include: ACTIVITY_INCLUDE,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(activityStateOf),
      nextAfterId:
        rows.length > query.limit ? (page[page.length - 1]!.id as Id<'BusinessActivity'>) : null,
    };
  }
}
