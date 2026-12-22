import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CategoryChain } from '../application/ports/category-age-rule.store';
import type { CategoryAllergenPresetStore } from '../application/ports/category-allergen-preset.store';
import {
  isPresetMark,
  presetOfRows,
  type AllergenPreset,
  type AllergenPresetRow,
} from '../domain/category-allergen-preset';
import type { CategoryStatus } from '../domain/platform-category';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link CategoryAllergenPresetStore} on `catalog.category_allergen_presets` (migration
 * `20261222040000_catalog_category_allergen_presets`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`. The chain of ancestors is
 * walked in memory over the (id, parent) pairs of the Market's tree (bounded by `MAX_TREE_NODES`).
 */
export class PrismaCategoryAllergenPresetStore implements CategoryAllergenPresetStore {
  constructor(private readonly prisma: PrismaService) {}

  async chainOf(market: MarketContext, id: Id<'Category'>): Promise<CategoryChain | null> {
    return (await this.chainsOf(market, [id]))[0] ?? null;
  }

  async chainsOf(
    market: MarketContext,
    ids: readonly Id<'Category'>[],
  ): Promise<readonly CategoryChain[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogPlatformCategory.findMany({
      where: { marketId: market.marketId },
      select: { id: true, parentId: true, status: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    const chains: CategoryChain[] = [];
    for (const id of ids) {
      const start = byId.get(id);
      if (start === undefined) continue;
      const chain: Id<'Category'>[] = [];
      const seen = new Set<string>();
      let at: (typeof rows)[number] | undefined = start;
      while (at !== undefined && !seen.has(at.id)) {
        seen.add(at.id);
        chain.push(at.id as Id<'Category'>);
        at = at.parentId === null ? undefined : byId.get(at.parentId);
      }
      chains.push({ id, status: start.status as CategoryStatus, chain });
    }
    return chains;
  }

  async rowsOf(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly AllergenPresetRow[]> {
    if (categoryIds.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogCategoryAllergenPreset.findMany({
      where: { marketId: market.marketId, categoryId: { in: [...categoryIds] } },
      select: { categoryId: true, allergenCode: true, mark: true },
    });
    return rows.flatMap((row) =>
      isPresetMark(row.mark)
        ? [
            {
              categoryId: row.categoryId as Id<'Category'>,
              allergenCode: row.allergenCode,
              mark: row.mark,
            },
          ]
        : [],
    );
  }

  async replace(
    market: MarketContext,
    categoryId: Id<'Category'>,
    preset: AllergenPreset,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<AllergenPreset> {
    const tx = this.prisma.tx(market);
    const held = presetOfRows(await this.rowsOf(market, [categoryId]));
    const wanted = new Map<string, 'contains' | 'may-contain'>([
      ...preset.contains.map((code) => [code, 'contains'] as const),
      ...preset.mayContain.map((code) => [code, 'may-contain'] as const),
    ]);
    // Rows no longer wanted go; each wanted row is changed, else inserted skipping a duplicate,
    // else changed. The caller runs this serializable, so two overlapping sets cannot mix: one fails
    // and is read again.
    await tx.catalogCategoryAllergenPreset.deleteMany({
      where: {
        marketId: market.marketId,
        categoryId,
        allergenCode: { notIn: [...wanted.keys()] },
      },
    });
    for (const [allergenCode, mark] of wanted) {
      const key = { marketId: market.marketId, categoryId, allergenCode };
      const change = { mark, updatedBy: accountId, updatedAt: toDate(now) };
      const changed = await tx.catalogCategoryAllergenPreset.updateMany({
        where: key,
        data: change,
      });
      if (changed.count > 0) continue;
      const created = await tx.catalogCategoryAllergenPreset.createMany({
        data: [
          {
            ...key,
            tenantId: market.tenantId,
            mark,
            createdBy: accountId,
            createdAt: toDate(now),
            updatedBy: accountId,
            updatedAt: toDate(now),
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 0) {
        await tx.catalogCategoryAllergenPreset.updateMany({ where: key, data: change });
      }
    }
    return held;
  }
}
