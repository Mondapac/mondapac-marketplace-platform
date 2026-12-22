import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AdminCategoryDetailRecord,
  AdminCategoryReader,
  AdminCategoryRevisionRecord,
  CategoryProductFacts,
} from '../application/ports/admin-category.reader';
import type { AdminStoredCategory, CategoryProductFact } from '../domain/category-admin-tree';
import type { CategoryStatus } from '../domain/platform-category';

/** The version of a Market tree that has no row yet: the one its first write creates. */
export const INITIAL_TREE_VERSION = 1;

/** The products read per statement; between two statements the time bound is checked. */
const PRODUCT_PAGE = 500;

/**
 * {@link AdminCategoryReader} on `catalog.platform_categories`, their revisions and names, and the
 * published products with their Offers (data design 3.4, 3.9). Plain Prisma reads, each scoped by
 * `market_id`; the counts are folded in memory by the domain (`adminCategoryTree`), so no raw SQL.
 */
export class PrismaAdminCategoryReader implements AdminCategoryReader {
  constructor(
    private readonly prisma: PrismaService,
    /** A monotonic clock in milliseconds; a test passes its own. */
    private readonly now: () => number = () => performance.now(),
    /** The products read per statement; a test passes a small one. */
    private readonly pageSize: number = PRODUCT_PAGE,
  ) {}

  async categories(market: MarketContext, limit: number): Promise<readonly AdminStoredCategory[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogPlatformCategory.findMany({
      where: { marketId: market.marketId },
      select: {
        id: true,
        parentId: true,
        slug: true,
        status: true,
        mergedIntoId: true,
        version: true,
        position: true,
        showInMenu: true,
        publishedRevision: {
          select: { revisionNo: true, names: { select: { locale: true, name: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Category'>,
      parentId: row.parentId as Id<'Category'> | null,
      slug: row.slug,
      status: row.status as CategoryStatus,
      mergedIntoId: row.mergedIntoId as Id<'Category'> | null,
      names: row.publishedRevision?.names ?? [],
      revisionNo: row.publishedRevision?.revisionNo ?? 0,
      version: row.version,
      position: row.position,
      showInMenu: row.showInMenu,
    }));
  }

  async treeVersion(market: MarketContext): Promise<number> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogCategoryTree.findFirst({
      where: { marketId: market.marketId },
      select: { version: true },
    });
    // No row yet (a Market whose tree nothing has written): the first structural write creates it
    // at version 1 and checks the page's version against that (PrismaPlatformCategoryRepository
    // .treeVersion), so the page must name 1, not 0; with 0 the first create was always stale.
    return row?.version ?? INITIAL_TREE_VERSION;
  }

  async productFacts(market: MarketContext, budgetMs: number): Promise<CategoryProductFacts> {
    const tx = this.prisma.tx(market);
    const started = this.now();
    const facts: CategoryProductFact[] = [];
    let afterId: string | null = null;
    for (;;) {
      const page: {
        id: string;
        publishedRevision: { categories: { categoryId: string }[] } | null;
        offers: { listed: boolean; tags: { id: string }[] }[];
      }[] = await tx.catalogProduct.findMany({
        where: {
          marketId: market.marketId,
          status: 'published',
          publishedRevisionId: { not: null },
          ...(afterId === null ? {} : { id: { gt: afterId } }),
        },
        select: {
          id: true,
          publishedRevision: { select: { categories: { select: { categoryId: true } } } },
          offers: {
            where: { marketId: market.marketId, status: { not: 'deleted' } },
            select: {
              listed: true,
              tags: { where: { status: 'active' }, select: { id: true }, take: 1 },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: this.pageSize,
      });
      for (const product of page) {
        facts.push({
          categoryIds: (product.publishedRevision?.categories ?? []).map((c) => c.categoryId),
          offers: product.offers.length,
          listedOffers: product.offers.filter((offer) => offer.listed).length,
          offersWithActiveTag: product.offers.filter((offer) => offer.tags.length > 0).length,
        });
      }
      if (page.length < this.pageSize) return { facts, complete: true };
      afterId = page[page.length - 1]!.id;
      if (this.now() - started >= budgetMs) return { facts, complete: false };
    }
  }

  async detail(
    market: MarketContext,
    id: Id<'Category'>,
  ): Promise<AdminCategoryDetailRecord | null> {
    const row = await this.prisma.tx(market).catalogPlatformCategory.findFirst({
      where: { marketId: market.marketId, id },
      select: {
        showInMenu: true,
        imageId: true,
        seoTitle: true,
        seoDescription: true,
        seoNoindex: true,
        hiddenById: true,
        createdByKind: true,
        publishedRevision: {
          select: {
            texts: { select: { locale: true, name: true, shortDescription: true, keywords: true } },
          },
        },
      },
    });
    if (row === null) return null;
    return {
      texts: [...(row.publishedRevision?.texts ?? [])]
        .sort((a, b) => (a.locale < b.locale ? -1 : 1))
        .map((text) => ({
          locale: text.locale,
          name: text.name,
          shortDescription: text.shortDescription,
          keywords: text.keywords,
        })),
      seo: { title: row.seoTitle, description: row.seoDescription, noindex: row.seoNoindex },
      showInMenu: row.showInMenu,
      imageId: row.imageId,
      hiddenById: row.hiddenById as Id<'Category'> | null,
      createdByKind: row.createdByKind === 'admin' ? 'admin' : 'seed',
    };
  }

  async revisions(
    market: MarketContext,
    id: Id<'Category'>,
    limit: number,
  ): Promise<readonly AdminCategoryRevisionRecord[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogPlatformCategoryRevision.findMany({
      where: { marketId: market.marketId, categoryId: id },
      select: {
        revisionNo: true,
        changeKind: true,
        authorKind: true,
        authorAccountId: true,
        parentId: true,
        createdAt: true,
        names: { select: { locale: true, name: true } },
      },
      orderBy: { revisionNo: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      revisionNo: row.revisionNo,
      changeKind: row.changeKind,
      authorKind: row.authorKind as 'seed' | 'admin',
      authorAccountId: row.authorAccountId as Id<'Account'> | null,
      parentId: row.parentId as Id<'Category'> | null,
      names: [...row.names].sort((a, b) => (a.locale < b.locale ? -1 : 1)),
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    }));
  }
}
