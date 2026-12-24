import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BrandDetailRecord,
  BrandListPage,
  BrandListQuery,
  BrandPageFilter,
  BrandPageQuery,
  BrandReader,
  BrandRowStats,
  BrandTextMark,
  MergeQueueRecord,
  PublicBrandRecord,
} from '../application/ports/brand.reader';
import type { BrandState } from '../domain/brand';
import type { BrandSpellings } from '../domain/brand-similarity';
import { likeLiteral } from './like-literal';
import { brandStateOf, brandTextOf } from './prisma-brand.repository';

/**
 * The instant as a `Date`, rounded up to the millisecond: rows written by the application have
 * millisecond precision, so `>= ceil(from)` and `< ceil(to)` keep a sub-millisecond bound exact.
 * The column is `timestamptz(6)` and the first migration's backfill wrote `now()` (microseconds),
 * so a backfilled row inside the same millisecond as a sub-millisecond bound may fall either way.
 */
function ceilDate(instant: Temporal.Instant): Date {
  const ms = instant.epochMilliseconds;
  return new Date(instant.epochNanoseconds % 1_000_000n === 0n ? ms : ms + 1);
}

/** The most brands a list sorted by product count reads before it sorts them. */
const SORT_BY_PRODUCTS_MAX = 20_000;

/** Brands per statement when the translations of a long list (an export) are read. */
const TEXT_BRANDS_PAGE = 1000;

/** A published product counts for its brand; a draft, a retired or a withdrawn one does not. */
const PUBLISHED = 'published';

function brandFilters(
  filter: BrandPageFilter,
  withProducts: readonly string[] | null = null,
): Prisma.CatalogBrandWhereInput[] {
  const filters: Prisma.CatalogBrandWhereInput[] = [];
  if (filter.ids != null) filters.push({ id: { in: [...filter.ids] } });
  if (filter.onlyWithoutLogo) filters.push({ logoImageId: null });
  if (filter.onlyProposedBySellers) filters.push({ proposedBySellerId: { not: null } });
  if (filter.onlyWithoutProducts && withProducts !== null) {
    filters.push({ id: { notIn: [...withProducts] } });
  }
  if (filter.status !== null) filters.push({ status: filter.status });
  if (filter.originCountry !== null) filters.push({ originCountry: filter.originCountry });
  if (filter.createdFrom !== null)
    filters.push({ createdAt: { gte: ceilDate(filter.createdFrom) } });
  if (filter.createdTo !== null) filters.push({ createdAt: { lt: ceilDate(filter.createdTo) } });
  if (filter.missingLocale !== null) {
    const locale = filter.missingLocale;
    filters.push({
      OR: [
        { summaryLocale: locale, summary: null },
        { summaryLocale: { not: locale }, texts: { none: { locale } } },
      ],
    });
  }
  if (filter.search !== null) {
    const typed = likeLiteral(filter.search);
    filters.push({
      OR: [
        { name: { contains: typed, mode: 'insensitive' } },
        { slug: { contains: typed.toLowerCase() } },
        { aliases: { some: { alias: { contains: typed, mode: 'insensitive' } } } },
      ],
    });
  }
  return filters;
}

/**
 * {@link BrandReader} on `catalog.brands`, `brand_aliases`, `brand_merge_candidates` and the
 * products that point at a brand. Brand statements carry no `marketId` (the models are exempt from
 * the market scope); every products statement carries the unit's. No join across modules: the
 * product count is a `count` on products by `brand_id`, the offers filter is catalog's own table.
 */
export class PrismaBrandReader implements BrandReader {
  constructor(private readonly prisma: PrismaService) {}

  /** The ids of the brands with a published product in the Market (only when the filter needs them). */
  async #brandsWithProducts(
    market: MarketContext,
    filter: BrandPageFilter,
  ): Promise<readonly string[] | null> {
    if (!filter.onlyWithoutProducts) return null;
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandId'],
      where: { marketId: market.marketId, status: PUBLISHED, brandId: { not: null } },
    });
    return rows.map((row) => row.brandId!);
  }

  async list(market: MarketContext, query: BrandListQuery): Promise<BrandListPage> {
    const tx = this.prisma.tx(market);
    const filters = brandFilters(query, await this.#brandsWithProducts(market, query));
    if (query.afterId !== null) {
      // Keyset by (name, id): the page starts after the row the cursor names.
      const cursor = await tx.catalogBrand.findFirst({
        where: { id: query.afterId },
        select: { name: true },
      });
      if (cursor === null) return { items: [], nextAfterId: null };
      filters.push({
        OR: [{ name: { gt: cursor.name } }, { name: cursor.name, id: { gt: query.afterId } }],
      });
    }
    const rows = await tx.catalogBrand.findMany({
      where: filters.length === 0 ? {} : { AND: filters },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(brandStateOf),
      nextAfterId: rows.length > query.limit ? (page[page.length - 1]!.id as Id<'Brand'>) : null,
    };
  }

  async page(market: MarketContext, query: BrandPageQuery): Promise<readonly BrandState[]> {
    const field = {
      name: 'name',
      status: 'status',
      created: 'createdAt',
      updated: 'updatedAt',
      products: 'name',
    }[query.sort] as 'name' | 'status' | 'createdAt' | 'updatedAt';
    const filters = brandFilters(query, await this.#brandsWithProducts(market, query));
    const tx = this.prisma.tx(market);
    const where: Prisma.CatalogBrandWhereInput = filters.length === 0 ? {} : { AND: filters };
    if (query.sort === 'products') return this.#pageByProducts(market, query, where);
    const rows = await tx.catalogBrand.findMany({
      where,
      orderBy: [{ [field]: query.direction }, { id: query.direction }],
      skip: query.offset,
      take: query.limit,
    });
    return rows.map(brandStateOf);
  }

  /**
   * A page sorted by published product count. Products point at a brand by a plain column (no
   * relation to order by), so the counts of the Market are read once, the matching brands are
   * ordered here (ties by name, then id) and the page is cut; the page's rows are then read.
   */
  async #pageByProducts(
    market: MarketContext,
    query: BrandPageQuery,
    where: Prisma.CatalogBrandWhereInput,
  ): Promise<readonly BrandState[]> {
    const tx = this.prisma.tx(market);
    const matching = await tx.catalogBrand.findMany({
      where,
      select: { id: true, name: true },
      take: SORT_BY_PRODUCTS_MAX,
    });
    const counts = await this.#productCounts(market);
    const sign = query.direction === 'asc' ? 1 : -1;
    const ordered = matching.sort((a, b) => {
      const byCount = (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0);
      if (byCount !== 0) return sign * byCount;
      if (a.name !== b.name) return a.name < b.name ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
    const ids = ordered.slice(query.offset, query.offset + query.limit).map((row) => row.id);
    if (ids.length === 0) return [];
    const rows = await tx.catalogBrand.findMany({ where: { id: { in: ids } } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row === undefined ? [] : [brandStateOf(row)];
    });
  }

  async #productCounts(market: MarketContext): Promise<ReadonlyMap<string, number>> {
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandId'],
      where: { marketId: market.marketId, status: PUBLISHED, brandId: { not: null } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.brandId!, row._count._all]));
  }

  async rowStats(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, BrandRowStats>> {
    const stats = new Map<Id<'Brand'>, BrandRowStats>();
    if (ids.length === 0) return stats;
    const tx = this.prisma.tx(market);
    const [products, aliases] = await Promise.all([
      tx.catalogProduct.groupBy({
        by: ['brandId', 'ownerSellerId'],
        where: { marketId: market.marketId, status: PUBLISHED, brandId: { in: [...ids] } },
        _count: { _all: true },
      }),
      tx.catalogBrandAlias.groupBy({
        by: ['brandId'],
        where: { brandId: { in: [...ids] } },
        _count: { _all: true },
      }),
    ]);
    const aliasCounts = new Map(aliases.map((row) => [row.brandId, row._count._all]));
    for (const id of ids) {
      const mine = products.filter((row) => row.brandId === id);
      stats.set(id, {
        productCount: mine.reduce((sum, row) => sum + row._count._all, 0),
        sellerCount: new Set(
          mine.flatMap((row) => (row.ownerSellerId === null ? [] : [row.ownerSellerId])),
        ).size,
        aliasCount: aliasCounts.get(id) ?? 0,
      });
    }
    return stats;
  }

  async textMarks(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, readonly BrandTextMark[]>> {
    const marks = new Map<Id<'Brand'>, BrandTextMark[]>();
    for (let at = 0; at < ids.length; at += TEXT_BRANDS_PAGE) {
      const rows = await this.prisma.tx(market).catalogBrandText.findMany({
        where: { brandId: { in: ids.slice(at, at + TEXT_BRANDS_PAGE) } },
        orderBy: [{ brandId: 'asc' }, { locale: 'asc' }],
        select: { brandId: true, locale: true, sourceFingerprint: true },
      });
      for (const { brandId, ...mark } of rows) {
        const own = marks.get(brandId as Id<'Brand'>);
        if (own === undefined) marks.set(brandId as Id<'Brand'>, [mark]);
        else own.push(mark);
      }
    }
    return marks;
  }

  async count(market: MarketContext, filter: BrandPageFilter): Promise<number> {
    const filters = brandFilters(filter, await this.#brandsWithProducts(market, filter));
    return this.prisma
      .tx(market)
      .catalogBrand.count({ where: filters.length === 0 ? {} : { AND: filters } });
  }

  async byIds(market: MarketContext, ids: readonly Id<'Brand'>[]): Promise<readonly BrandState[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma
      .tx(market)
      .catalogBrand.findMany({ where: { id: { in: [...ids] } } });
    return rows.map(brandStateOf);
  }

  async activeSpellings(market: MarketContext, limit: number): Promise<readonly BrandSpellings[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: { status: 'active' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: {
        id: true,
        name: true,
        aliases: { orderBy: { alias: 'asc' }, select: { alias: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id as Id<'Brand'>,
      name: row.name,
      aliases: row.aliases.map((alias) => alias.alias),
    }));
  }

  async detail(market: MarketContext, id: Id<'Brand'>): Promise<BrandDetailRecord | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogBrand.findFirst({
      where: { id },
      include: {
        aliases: { orderBy: [{ alias: 'asc' }], select: { alias: true } },
        archivedAliases: { orderBy: [{ alias: 'asc' }], select: { alias: true } },
        texts: { orderBy: { locale: 'asc' } },
      },
    });
    if (row === null) return null;
    const productCount = await tx.catalogProduct.count({
      where: { marketId: market.marketId, brandId: id },
    });
    return {
      brand: brandStateOf(row),
      aliases: row.aliases.map((alias) => alias.alias),
      archivedAliases: row.archivedAliases.map((alias) => alias.alias),
      texts: row.texts.map(brandTextOf),
      productCount,
    };
  }

  async linkedTexts(
    market: MarketContext,
    id: Id<'Brand'>,
  ): Promise<readonly { readonly text: string; readonly count: number }[]> {
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandText'],
      where: {
        marketId: market.marketId,
        status: PUBLISHED,
        brandId: id,
        brandText: { not: null },
      },
      _count: { _all: true },
    });
    return rows.map((row) => ({ text: row.brandText!, count: row._count._all }));
  }

  async openUnlinkedTexts(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<
    readonly { readonly nameKey: string; readonly text: string; readonly count: number }[]
  > {
    if (nameKeys.length === 0) return [];
    const tx = this.prisma.tx(market);
    const ignored = await tx.catalogIgnoredBrandName.findMany({
      where: { marketId: market.marketId, nameKey: { in: [...nameKeys] } },
      select: { nameKey: true },
    });
    const skip = new Set(ignored.map((row) => row.nameKey));
    const keys = nameKeys.filter((key) => !skip.has(key));
    if (keys.length === 0) return [];
    const rows = await tx.catalogProduct.groupBy({
      by: ['brandTextKey', 'brandText'],
      where: {
        marketId: market.marketId,
        status: PUBLISHED,
        brandId: null,
        brandTextKey: { in: keys },
      },
      _count: { _all: true },
    });
    return rows.flatMap((row) =>
      row.brandTextKey === null || row.brandText === null
        ? []
        : [{ nameKey: row.brandTextKey, text: row.brandText, count: row._count._all }],
    );
  }

  async mergeQueue(market: MarketContext, limit: number): Promise<readonly MergeQueueRecord[]> {
    const tx = this.prisma.tx(market);
    // The oldest open groups first: the keys by their earliest detection, then by key.
    const groups = await tx.catalogBrandMergeCandidate.groupBy({
      by: ['groupKey'],
      where: { status: 'open' },
      _min: { detectedAt: true },
      orderBy: [{ _min: { detectedAt: 'asc' } }, { groupKey: 'asc' }],
      take: limit,
    });
    if (groups.length === 0) return [];
    const rows = await tx.catalogBrandMergeCandidate.findMany({
      where: { status: 'open', groupKey: { in: groups.map((group) => group.groupKey) } },
      include: { brand: true },
      orderBy: [{ brand: { name: 'asc' } }, { brandId: 'asc' }],
    });
    const counts = new Map<string, number>();
    for (const row of rows) {
      counts.set(
        row.brandId,
        await tx.catalogProduct.count({
          where: { marketId: market.marketId, brandId: row.brandId },
        }),
      );
    }
    return groups.map((group) => ({
      groupKey: group.groupKey,
      brands: rows
        .filter((row) => row.groupKey === group.groupKey)
        .map((row) => ({
          brand: brandStateOf(row.brand),
          productCount: counts.get(row.brandId) ?? 0,
        })),
    }));
  }

  async publicBySlug(market: MarketContext, slug: string): Promise<PublicBrandRecord | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogBrand.findFirst({
      where: { slug, status: 'active' },
      include: { texts: { orderBy: { locale: 'asc' }, select: { locale: true, summary: true } } },
    });
    if (row === null) return null;
    // Live in this Market: published, with a published revision and an Offer that is on sale. The
    // same facts the storefront reads decide an Offer's and a product's visibility.
    const liveProductCount = await tx.catalogProduct.count({
      where: {
        marketId: market.marketId,
        brandId: row.id,
        status: 'published',
        publishedRevisionId: { not: null },
        offers: { some: { marketId: market.marketId, status: 'published', listed: true } },
      },
    });
    return { brand: brandStateOf(row), texts: row.texts, liveProductCount };
  }

  async mergedBySlug(market: MarketContext, slug: string): Promise<BrandState | null> {
    const row = await this.prisma.tx(market).catalogBrand.findFirst({
      where: { slug, status: 'archived', mergedIntoId: { not: null } },
    });
    return row === null ? null : brandStateOf(row);
  }

  async liveProductIds(
    market: MarketContext,
    slug: string,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const brand = await this.prisma.tx(market).catalogBrand.findFirst({
      where: { slug, status: 'active' },
      select: { id: true },
    });
    return brand === null ? [] : this.liveProductsOf(market, brand.id, limit);
  }

  async liveProductIdsById(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const brand = await this.prisma.tx(market).catalogBrand.findFirst({
      where: { id: brandId, status: 'active' },
      select: { id: true },
    });
    return brand === null ? [] : this.liveProductsOf(market, brand.id, limit);
  }

  async liveBrandsByIds(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<readonly BrandState[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: { id: { in: [...new Set(ids)] }, status: 'active' },
    });
    if (rows.length === 0) return [];
    const live = await this.prisma.tx(market).catalogProduct.findMany({
      where: { ...this.liveProductWhere(market), brandId: { in: rows.map((row) => row.id) } },
      distinct: ['brandId'],
      select: { brandId: true },
    });
    const withProducts = new Set(live.map((row) => row.brandId));
    return rows.filter((row) => withProducts.has(row.id)).map(brandStateOf);
  }

  async brandIdsOfLiveProducts(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, Id<'Brand'>>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        ...this.liveProductWhere(market),
        id: { in: [...new Set(productIds)] },
        brandId: { not: null },
      },
      select: { id: true, brandId: true },
    });
    const brandIds = [...new Set(rows.map((row) => row.brandId as string))];
    const active = new Set(
      (
        await this.prisma.tx(market).catalogBrand.findMany({
          where: { id: { in: brandIds }, status: 'active' },
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    return new Map(
      rows
        .filter((row) => active.has(row.brandId as string))
        .map((row) => [row.id as Id<'Product'>, row.brandId as Id<'Brand'>] as const),
    );
  }

  /** A live product in this Market: published, with an Offer on sale (the brand page's rule). */
  private liveProductWhere(market: MarketContext) {
    return {
      marketId: market.marketId,
      status: 'published',
      publishedRevisionId: { not: null },
      offers: { some: { marketId: market.marketId, status: 'published', listed: true } },
    } as const;
  }

  private async liveProductsOf(
    market: MarketContext,
    brandId: string,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        brandId,
        status: 'published',
        publishedRevisionId: { not: null },
        offers: { some: { marketId: market.marketId, status: 'published', listed: true } },
      },
      orderBy: [{ id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'Product'>);
  }

  async publicActive(market: MarketContext, limit: number): Promise<readonly BrandState[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: { status: 'active' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(brandStateOf);
  }

  async sellerHasOwnBrandProduct(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogProduct.findFirst({
      where: {
        marketId: market.marketId,
        ownerSellerId: sellerId,
        scope: 'SELLER',
        ownBrand: true,
        status: { not: 'discarded' },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async proposalsBy(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly BrandState[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: { proposedBySellerId: sellerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(brandStateOf);
  }
}
