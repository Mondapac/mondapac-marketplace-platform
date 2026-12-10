import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CategoryAgeRuleStore,
  CategoryChain,
} from '../application/ports/category-age-rule.store';
import {
  WHOLE_MARKET_CODE,
  isAgeRuleMinimum,
  type AgeRuleMinimum,
  type CategoryAgeRule,
} from '../domain/category-age-rule';
import type { CategoryStatus } from '../domain/platform-category';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link CategoryAgeRuleStore} on `catalog.category_age_rules` (migration
 * `20261210120000_catalog_category_age_rules`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`. The chain of ancestors
 * is walked in memory over the (id, parent) pairs of the Market's tree, which is bounded by
 * `MAX_TREE_NODES`.
 */
export class PrismaCategoryAgeRuleStore implements CategoryAgeRuleStore {
  constructor(private readonly prisma: PrismaService) {}

  async chainOf(market: MarketContext, id: Id<'Category'>): Promise<CategoryChain | null> {
    const rows = await this.prisma.tx(market).catalogPlatformCategory.findMany({
      where: { marketId: market.marketId },
      select: { id: true, parentId: true, status: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    const start = byId.get(id);
    if (start === undefined) return null;
    const chain: Id<'Category'>[] = [];
    const seen = new Set<string>();
    let at: (typeof rows)[number] | undefined = start;
    while (at !== undefined && !seen.has(at.id)) {
      seen.add(at.id);
      chain.push(at.id as Id<'Category'>);
      at = at.parentId === null ? undefined : byId.get(at.parentId);
    }
    return { id, status: start.status as CategoryStatus, chain };
  }

  async rulesOf(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly CategoryAgeRule[]> {
    if (categoryIds.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogCategoryAgeRule.findMany({
      where: { marketId: market.marketId, categoryId: { in: [...categoryIds] } },
      select: { categoryId: true, regionCode: true, minimumAge: true },
    });
    return rows.flatMap((row) =>
      isAgeRuleMinimum(row.minimumAge)
        ? [
            {
              categoryId: row.categoryId as Id<'Category'>,
              regionCode: row.regionCode === WHOLE_MARKET_CODE ? null : row.regionCode,
              minimumAge: row.minimumAge,
            },
          ]
        : [],
    );
  }

  async set(
    market: MarketContext,
    rule: CategoryAgeRule,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<AgeRuleMinimum | null> {
    const tx = this.prisma.tx(market);
    const regionCode = rule.regionCode ?? WHOLE_MARKET_CODE;
    const key = { marketId: market.marketId, categoryId: rule.categoryId, regionCode };
    // One statement: two admins setting the same place at once both succeed (the last age wins)
    // instead of one failing on the key. The age held before is read first, for the audit only.
    const held = await tx.catalogCategoryAgeRule.findFirst({
      where: key,
      select: { minimumAge: true },
    });
    // The Market guard wants `marketId` at the top of `where`, which a compound-key upsert hides,
    // so: change the row, else insert it skipping a duplicate, else change the row a racing admin
    // just inserted. Two admins on one place both succeed and the last age wins.
    const change = { minimumAge: rule.minimumAge, updatedBy: accountId, updatedAt: toDate(now) };
    const changed = await tx.catalogCategoryAgeRule.updateMany({ where: key, data: change });
    if (changed.count === 0) {
      const created = await tx.catalogCategoryAgeRule.createMany({
        data: [
          {
            ...key,
            tenantId: market.tenantId,
            minimumAge: rule.minimumAge,
            createdBy: accountId,
            createdAt: toDate(now),
            updatedBy: accountId,
            updatedAt: toDate(now),
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 0) {
        await tx.catalogCategoryAgeRule.updateMany({ where: key, data: change });
      }
    }
    return held !== null && isAgeRuleMinimum(held.minimumAge) ? held.minimumAge : null;
  }

  async remove(
    market: MarketContext,
    categoryId: Id<'Category'>,
    regionCode: string | null,
  ): Promise<AgeRuleMinimum | null> {
    const tx = this.prisma.tx(market);
    const key = {
      marketId: market.marketId,
      categoryId,
      regionCode: regionCode ?? WHOLE_MARKET_CODE,
    };
    // One DELETE ... RETURNING-style step: deleteMany answers how many rows went, so two admins
    // removing the same rule never both report a change.
    const held = await tx.catalogCategoryAgeRule.findFirst({
      where: key,
      select: { minimumAge: true },
    });
    if (held === null) return null;
    const { count } = await tx.catalogCategoryAgeRule.deleteMany({ where: key });
    return count > 0 && isAgeRuleMinimum(held.minimumAge) ? held.minimumAge : null;
  }
}
