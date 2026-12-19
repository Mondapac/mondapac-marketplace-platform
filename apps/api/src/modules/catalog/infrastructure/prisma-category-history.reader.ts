import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CategoryHistoryFacts,
  CategoryHistoryReader,
  CategoryHistoryRevisionRecord,
  CategoryLabelRecord,
} from '../application/ports/category-history.reader';
import type { CategoryText } from '../domain/category-edit';
import type { CategoryStatus } from '../domain/platform-category';

const instant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const byLocale = <T extends { readonly locale: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => (a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0));

/**
 * {@link CategoryHistoryReader} on `catalog.platform_category_revisions` with their names and
 * texts, `platform_categories` and `platform_category_slug_history`. Plain Prisma reads, each
 * scoped by `market_id`; the revisions are read by the unique (market, category, revision_no)
 * index, newest first.
 */
export class PrismaCategoryHistoryReader implements CategoryHistoryReader {
  constructor(private readonly prisma: PrismaService) {}

  async facts(market: MarketContext, id: Id<'Category'>): Promise<CategoryHistoryFacts | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogPlatformCategory.findFirst({
      where: { marketId: market.marketId, id },
      select: { slug: true, status: true, mergedIntoId: true },
    });
    if (row === null) return null;
    const retired = await tx.catalogPlatformCategorySlugHistory.findMany({
      where: { marketId: market.marketId, categoryId: id },
      select: { slug: true, retiredAt: true },
      orderBy: [{ retiredAt: 'asc' }, { slug: 'asc' }],
    });
    return {
      slug: row.slug,
      status: row.status as CategoryStatus,
      mergedIntoId: row.mergedIntoId as Id<'Category'> | null,
      retiredSlugs: retired.map((entry) => ({
        slug: entry.slug,
        retiredAt: instant(entry.retiredAt),
      })),
    };
  }

  async revisionsBelow(
    market: MarketContext,
    id: Id<'Category'>,
    below: number | null,
    limit: number,
  ): Promise<readonly CategoryHistoryRevisionRecord[]> {
    const rows = await this.prisma.tx(market).catalogPlatformCategoryRevision.findMany({
      where: {
        marketId: market.marketId,
        categoryId: id,
        ...(below === null ? {} : { revisionNo: { lt: below } }),
      },
      select: {
        revisionNo: true,
        changeKind: true,
        authorKind: true,
        authorAccountId: true,
        parentId: true,
        reason: true,
        createdAt: true,
        names: { select: { locale: true, name: true } },
        texts: { select: { locale: true, name: true, shortDescription: true, keywords: true } },
      },
      orderBy: [{ revisionNo: 'desc' }],
      take: limit,
    });
    return rows.map((row) => {
      const texts: CategoryText[] = row.texts.map((text) => ({
        locale: text.locale,
        name: text.name,
        shortDescription: text.shortDescription,
        keywords: text.keywords,
      }));
      // A name row with no text row (older revisions) is a text with only a name.
      for (const name of row.names) {
        if (!texts.some((text) => text.locale === name.locale)) {
          texts.push({
            locale: name.locale,
            name: name.name,
            shortDescription: null,
            keywords: [],
          });
        }
      }
      return {
        revisionNo: row.revisionNo,
        changeKind: row.changeKind,
        authorKind: row.authorKind as 'seed' | 'admin',
        authorAccountId: row.authorAccountId as Id<'Account'> | null,
        parentId: row.parentId as Id<'Category'> | null,
        reason: row.reason,
        texts: byLocale(texts),
        createdAt: instant(row.createdAt),
      };
    });
  }

  async labelsOf(
    market: MarketContext,
    ids: readonly Id<'Category'>[],
  ): Promise<ReadonlyMap<string, CategoryLabelRecord>> {
    const labels = new Map<string, CategoryLabelRecord>();
    if (ids.length === 0) return labels;
    const rows = await this.prisma.tx(market).catalogPlatformCategory.findMany({
      where: { marketId: market.marketId, id: { in: [...new Set(ids)] } },
      select: {
        id: true,
        slug: true,
        publishedRevision: { select: { names: { select: { locale: true, name: true } } } },
      },
    });
    for (const row of rows) {
      labels.set(row.id, { slug: row.slug, names: byLocale(row.publishedRevision?.names ?? []) });
    }
    return labels;
  }
}
