import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MeasureSettings } from '@mondapac/shared-kernel';
import { instantRangeOn } from '../../../platform/list-query';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { readTaxDefaultsFrom } from './tax-defaults.read';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  ListPage,
  OwnCatalogReader,
  OwnOfferSort,
  OwnOffersFilter,
  OwnOfferSellUnitView,
  OwnProductRow,
  OwnProductIdsResult,
  OwnProductViewTotals,
  OwnProductSort,
  OwnProductsFilter,
  OwnProductsPageResult,
  OwnSortDirection,
  PendingRevisionRow,
  ProductForm,
  ProductFormCategory,
  ProductFormField,
  ProductLabel,
  OfferQueueFilter,
  RevisionQueueFilter,
} from '../application/ports/own-catalog.reader';
import type { CatalogMarketPolicy } from '../application/ports/catalog-market-policy';
import type { FamilyGroup } from '../domain/attribute-family';
import type { Offer, OfferStatus } from '../domain/offer';
import type { Product, ProductStatus } from '../domain/product';
import type { WorkingCopy } from '../domain/working-copy';
import { offerFromRow } from './prisma-offer.repository';
import { productFromRow } from './prisma-product.repository';
import { offerQueueAnd, revisionQueueSearchWhere } from './review-queue-search';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Hard ceiling on a page, whatever the caller asks. */
const MAX_PAGE = 100;

/** Sorting by name holds the matching products in memory; more than this must be narrowed. */
export const OWN_NAME_SORT_LIMIT = 500;

/** Escapes `\\`, `%` and `_`, so a search term is matched as typed (LIKE patterns). */
const literal = (term: string): string => term.replace(/[\\%_]/g, (char) => `\\${char}`);

/**
 * A condition on the revision a row shows: the published one, else (never published) the pending
 * one.
 */
const viaShownRevision = (
  condition: Prisma.CatalogProductRevisionWhereInput,
): Prisma.CatalogProductWhereInput => ({
  OR: [
    { publishedRevision: { is: condition } },
    { publishedRevisionId: null, pendingRevision: { is: condition } },
  ],
});

/**
 * A condition on the value a row shows. While the product has a working copy (a draft) the draft
 * is what the list displays, so only the draft is matched; without one, the shown revision is.
 */
const viaDraftOrShown = (
  draft: Prisma.CatalogProductWorkingCopyWhereInput,
  revision: Prisma.CatalogProductRevisionWhereInput,
): Prisma.CatalogProductWhereInput => ({
  OR: [
    { workingCopy: { is: draft } },
    { AND: [{ workingCopy: { is: null } }, viaShownRevision(revision)] },
  ],
});

/**
 * The seller's list filter. A name or a category is matched on what the row shows: the draft when
 * there is one, else the shown revision. The category is the displayed (first) one.
 */
function listWhere(
  market: MarketContext,
  sellerId: Id<'Seller'>,
  filter: OwnProductsFilter,
): Prisma.CatalogProductWhereInput {
  const and: Prisma.CatalogProductWhereInput[] = [];
  if (filter.categoryId !== null) {
    // The first category: index 0 of the draft, position 1 of a revision (numbered from 1).
    and.push(
      viaDraftOrShown(
        { content: { path: ['categoryIds', '0'], equals: filter.categoryId } },
        { categories: { some: { categoryId: filter.categoryId, position: 1 } } },
      ),
    );
  }
  if (filter.text !== null) {
    const part = literal(filter.text);
    and.push({
      OR: [
        { productCode: { contains: part, mode: 'insensitive' } },
        viaDraftOrShown(
          {
            content: {
              path: ['texts', filter.locale, 'name'],
              string_contains: part,
              mode: 'insensitive',
            },
          },
          {
            texts: {
              some: { locale: filter.locale, name: { contains: part, mode: 'insensitive' } },
            },
          },
        ),
      ],
    });
  }
  return {
    marketId: market.marketId,
    scope: 'SELLER',
    ownerSellerId: sellerId,
    status: { in: [...filter.statuses] },
    ...(filter.productIds === undefined ? {} : { id: { in: [...filter.productIds] } }),
    ...(filter.inReview ? { pendingRevisionId: { not: null } } : {}),
    ...(filter.paused === null ? {} : { pausedAt: filter.paused ? { not: null } : null }),
    ...(filter.typeCode === null ? {} : { typeCode: filter.typeCode }),
    ...(and.length === 0 ? {} : { AND: and }),
  };
}

/** The statuses an Offer list can show: everything but `deleted`. */
const OFFER_LIST_STATUSES = [
  'draft',
  'pending-first-publish',
  'changes-needed',
  'published',
] as const satisfies readonly OfferStatus[];

/**
 * The seller's own Offers that `filter` keeps: the owner and the Market are in every statement.
 * Text matches the seller SKU, the product code, or the product's published name in the locale.
 */
function offersWhere(
  market: MarketContext,
  sellerId: Id<'Seller'>,
  filter: OwnOffersFilter,
): Prisma.CatalogOfferWhereInput {
  const part = filter.text === null ? null : literal(filter.text);
  return {
    marketId: market.marketId,
    sellerId,
    status: { in: [...filter.statuses] },
    ...(filter.listed === null ? {} : { listed: filter.listed }),
    ...(filter.offerIds == null ? {} : { id: { in: [...filter.offerIds] } }),
    ...(filter.productIds == null ? {} : { productId: { in: [...filter.productIds] } }),
    ...(part === null
      ? {}
      : {
          OR: [
            { sellerSku: { contains: part, mode: 'insensitive' } },
            {
              product: {
                is: {
                  marketId: market.marketId,
                  OR: [
                    { productCode: { contains: part, mode: 'insensitive' } },
                    {
                      publishedRevision: {
                        is: {
                          marketId: market.marketId,
                          texts: {
                            some: {
                              marketId: market.marketId,
                              locale: filter.locale,
                              name: { contains: part, mode: 'insensitive' },
                            },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The draft's name in a locale, read defensively: a draft is only shape-checked at save. */
function draftNameIn(content: unknown, locale: string): string | null {
  if (!isRecord(content) || !isRecord(content['texts'])) return null;
  const entry = content['texts'][locale];
  const name = isRecord(entry) ? entry['name'] : undefined;
  return typeof name === 'string' && name !== '' ? name : null;
}

function draftIds(content: unknown, key: 'categoryIds' | 'imageIds'): readonly string[] {
  if (!isRecord(content)) return [];
  const list = content[key];
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === 'string').slice(0, 20)
    : [];
}

/** The columns the list needs of a product, read in the one statement that picks the page. */
const LIST_SELECT = {
  id: true,
  productCode: true,
  typeCode: true,
  status: true,
  pausedAt: true,
  publishedRevisionId: true,
  pendingRevisionId: true,
  pendingSubmittedAt: true,
  lastChangedAt: true,
  createdAt: true,
  workingCopy: { select: { content: true } },
} satisfies Prisma.CatalogProductSelect;

type ListedProduct = Prisma.CatalogProductGetPayload<{ select: typeof LIST_SELECT }>;

/** The revision a row shows: the published one, else the pending one. */
const shownRevisionOf = (row: ListedProduct): string | null =>
  row.publishedRevisionId ?? row.pendingRevisionId;

/**
 * The draft's content while the product has a working copy, else null. With a working copy the
 * list shows the draft's name and category alone (and filters on them), never the revision's.
 */
const draftContentOf = (row: ListedProduct): unknown => row.workingCopy?.content ?? null;

/**
 * The SELLER products of the Market with a pending revision that `filter` keeps: one seller (the
 * owner), a first publication (never published) or an update, a pending revision with or without a
 * photo. The `pendingRevision` relation is the product's own pointer (same product, same Market).
 */
/** The submit-time range of a queue filter on one column. */
function submittedWhere<K extends string>(column: K, filter: OfferQueueFilter) {
  return instantRangeOn(column, {
    from: filter.submittedFrom ?? null,
    to: filter.submittedTo ?? null,
  });
}

/** The Offers waiting for their first publication that `filter` keeps. */
function pendingOffersWhere(market: MarketContext, filter: OfferQueueFilter) {
  return {
    marketId: market.marketId,
    status: 'pending-first-publish',
    ...(filter.sellerId === undefined ? {} : { sellerId: filter.sellerId }),
    ...submittedWhere('submittedAt', filter),
    AND: offerQueueAnd(filter),
  };
}

function pendingRevisionsWhere(market: MarketContext, filter: RevisionQueueFilter) {
  return {
    marketId: market.marketId,
    scope: 'SELLER',
    pendingRevisionId: { not: null },
    ...(filter.sellerId === undefined ? {} : { ownerSellerId: filter.sellerId }),
    ...submittedWhere('pendingSubmittedAt', filter),
    ...(filter.firstPublication === undefined
      ? {}
      : { publishedRevisionId: filter.firstPublication ? null : { not: null } }),
    ...(filter.hasImages === undefined
      ? {}
      : { pendingRevision: { images: filter.hasImages ? { some: {} } : { none: {} } } }),
    ...(filter.search === undefined ? {} : { AND: [revisionQueueSearchWhere(filter.search)] }),
  } satisfies Prisma.CatalogProductWhereInput;
}

/**
 * The thumbnail of a product label: the first clean photo of the published revision. A PLATFORM
 * product's photo is served only by the public route, which serves a published, unpaused product
 * only; for any other PLATFORM product there is no thumbnail rather than an id that would 404.
 */
function thumbnailOf(row: {
  readonly scope: string;
  readonly status: string;
  readonly pausedAt: Date | null;
  readonly publishedRevision: { readonly images: readonly { readonly imageId: string }[] } | null;
}): Id<'ProductImage'> | null {
  if (row.scope === 'PLATFORM' && (row.status !== 'published' || row.pausedAt !== null)) {
    return null;
  }
  return (row.publishedRevision?.images[0]?.imageId ?? null) as Id<'ProductImage'> | null;
}

/**
 * {@link OwnCatalogReader} on `catalog.products`, `offers` and `product_working_copies`. Every
 * statement goes through `PrismaService.tx(market)` with `marketId` and the owning seller in
 * `where`; ordering by the UUID v7 id is time order and needs no extra column.
 */
export class PrismaOwnCatalogReader implements OwnCatalogReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: Pick<CatalogMarketPolicy, 'taxCategoryCodes'>,
  ) {}

  async listProducts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: ListPage<'Product'>,
  ): Promise<readonly Product[]> {
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        scope: 'SELLER',
        ownerSellerId: sellerId,
        status: { notIn: ['discarded', 'withdrawn'] },
        ...(page.afterId === null ? {} : { id: { lt: page.afterId } }),
      },
      include: { variants: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      orderBy: { id: 'desc' },
      take: Math.min(page.limit, MAX_PAGE),
    });
    return rows.map(productFromRow);
  }

  async countProductViews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
  ): Promise<OwnProductViewTotals> {
    const tx = this.prisma.tx(market);
    // Two statements: the products per status, and those with a pending revision.
    const groups = await tx.catalogProduct.groupBy({
      by: ['status'],
      where: listWhere(market, sellerId, { ...filter, inReview: false }),
      _count: { _all: true },
    });
    const inReview = await tx.catalogProduct.count({
      where: listWhere(market, sellerId, { ...filter, inReview: true }),
    });
    return {
      byStatus: Object.fromEntries(groups.map((group) => [group.status, group._count._all])),
      inReview,
    };
  }

  async listProductPage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
    order: { readonly sort: OwnProductSort; readonly direction: OwnSortDirection },
    page: { readonly offset: number; readonly limit: number },
  ): Promise<OwnProductsPageResult> {
    const tx = this.prisma.tx(market);
    const where = listWhere(market, sellerId, filter);
    let picked: ListedProduct[];
    if (order.sort === 'name') {
      const found = await this.nameSorted(market, where, filter.locale, order.direction);
      if (found === null) return { kind: 'too-broad' };
      picked = found.slice(page.offset, page.offset + page.limit);
    } else {
      const column = order.sort === 'created' ? 'createdAt' : 'lastChangedAt';
      picked = await tx.catalogProduct.findMany({
        where,
        select: LIST_SELECT,
        orderBy: [{ [column]: order.direction }, { id: order.direction }],
        skip: page.offset,
        take: page.limit,
      });
    }
    return { kind: 'rows', rows: await this.productRows(market, sellerId, picked, filter.locale) };
  }

  async listProductIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
    order: { readonly sort: OwnProductSort; readonly direction: OwnSortDirection },
    limit: number,
  ): Promise<OwnProductIdsResult> {
    const where = listWhere(market, sellerId, filter);
    if (order.sort === 'name') {
      const found = await this.nameSorted(market, where, filter.locale, order.direction);
      if (found === null) return { kind: 'too-broad' };
      return { kind: 'ids', ids: found.slice(0, limit).map((row) => row.id as Id<'Product'>) };
    }
    const column = order.sort === 'created' ? 'createdAt' : 'lastChangedAt';
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where,
      select: { id: true },
      orderBy: [{ [column]: order.direction }, { id: order.direction }],
      take: limit,
    });
    return { kind: 'ids', ids: rows.map((row) => row.id as Id<'Product'>) };
  }

  async listProductRowsByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    productIds: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly OwnProductRow[]> {
    const wanted = productIds.slice(0, MAX_PAGE);
    if (wanted.length === 0) return [];
    // The owner and the Market only: a product that changed status since the ids were read still
    // belongs to the snapshot; one that left the seller's list altogether is absent.
    const found = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        scope: 'SELLER',
        ownerSellerId: sellerId,
        status: { notIn: ['discarded', 'withdrawn'] },
        id: { in: [...wanted] },
      },
      select: LIST_SELECT,
    });
    const byId = new Map(found.map((row) => [row.id, row]));
    const picked = wanted.flatMap((id) => byId.get(id) ?? []);
    return this.productRows(market, sellerId, picked, locale);
  }

  /**
   * The products `where` keeps in name order (the name in `locale`, a product without one last),
   * or null when more than {@link OWN_NAME_SORT_LIMIT} match.
   */
  private async nameSorted(
    market: MarketContext,
    where: Prisma.CatalogProductWhereInput,
    locale: string,
    direction: OwnSortDirection,
  ): Promise<ListedProduct[] | null> {
    const found = await this.prisma.tx(market).catalogProduct.findMany({
      where,
      select: LIST_SELECT,
      orderBy: { id: 'asc' },
      take: OWN_NAME_SORT_LIMIT + 1,
    });
    if (found.length > OWN_NAME_SORT_LIMIT) return null;
    // The revision's name is read only for the rows that show it (no draft).
    const names = await this.revisionNames(
      market,
      found.flatMap((row) =>
        row.workingCopy !== null || shownRevisionOf(row) === null ? [] : [shownRevisionOf(row)!],
      ),
      locale,
    );
    const nameOf = (row: ListedProduct): string | null => {
      if (row.workingCopy !== null) return draftNameIn(draftContentOf(row), locale);
      const revisionId = shownRevisionOf(row);
      return revisionId === null ? null : (names.get(revisionId) ?? null);
    };
    const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    const sign = direction === 'asc' ? 1 : -1;
    found.sort((a, b) => {
      const left = nameOf(a);
      const right = nameOf(b);
      // A product without a name in the locale sorts last in either direction.
      if (left === null || right === null) {
        if (left === right) return a.id < b.id ? -1 : 1;
        return left === null ? 1 : -1;
      }
      return sign * collator.compare(left, right) || (a.id < b.id ? -1 : 1);
    });
    return found;
  }

  private async revisionNames(
    market: MarketContext,
    revisionIds: readonly string[],
    locale: string,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const tx = this.prisma.tx(market);
    // Chunks keep each statement's parameter list short.
    for (let start = 0; start < revisionIds.length; start += 1000) {
      const texts = await tx.catalogProductRevisionText.findMany({
        where: {
          marketId: market.marketId,
          locale,
          revisionId: { in: revisionIds.slice(start, start + 1000) },
        },
        select: { revisionId: true, name: true },
      });
      for (const text of texts) names.set(text.revisionId, text.name);
    }
    return names;
  }

  /** The rows of one page (at most 100), in the order of `picked`. */
  private async productRows(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    picked: readonly ListedProduct[],
    locale: string,
  ): Promise<readonly OwnProductRow[]> {
    if (picked.length === 0) return [];
    const tx = this.prisma.tx(market);
    const productIds = picked.map((row) => row.id).slice(0, MAX_PAGE);
    const revisionIds = picked.flatMap((row) => shownRevisionOf(row) ?? []);
    const revisions =
      revisionIds.length === 0
        ? []
        : await tx.catalogProductRevision.findMany({
            where: { marketId: market.marketId, id: { in: revisionIds } },
            select: {
              id: true,
              texts: { where: { locale }, select: { name: true } },
              categories: { orderBy: { position: 'asc' }, take: 1, select: { categoryId: true } },
              images: {
                where: { image: { state: 'clean' } },
                orderBy: { position: 'asc' },
                take: 1,
                select: { imageId: true },
              },
            },
          });
    const revisionById = new Map(revisions.map((row) => [row.id, row]));
    // The draft's photos count only while they are not taken down.
    const draftImageIds = picked.flatMap((row) => draftIds(draftContentOf(row), 'imageIds'));
    const cleanImages =
      draftImageIds.length === 0
        ? []
        : await tx.catalogProductImage.findMany({
            where: {
              marketId: market.marketId,
              productId: { in: productIds },
              id: { in: draftImageIds },
              state: 'clean',
            },
            select: { id: true, productId: true },
          });
    const cleanOf = new Set(cleanImages.map((row) => `${row.productId}/${row.id}`));
    // With a draft the draft's category and name are shown (and filtered on), else the revision's.
    const categoryOf = (entry: ListedProduct): string | null => {
      if (entry.workingCopy !== null)
        return draftIds(draftContentOf(entry), 'categoryIds')[0] ?? null;
      const revisionId = shownRevisionOf(entry);
      return revisionId === null
        ? null
        : (revisionById.get(revisionId)?.categories[0]?.categoryId ?? null);
    };
    const categoryIds = [...new Set(picked.flatMap((entry) => categoryOf(entry) ?? []))];
    const categories =
      categoryIds.length === 0
        ? []
        : await tx.catalogPlatformCategory.findMany({
            where: { marketId: market.marketId, id: { in: categoryIds } },
            select: {
              id: true,
              publishedRevision: {
                select: { names: { where: { locale }, select: { name: true } } },
              },
            },
          });
    const categoryName = new Map(
      categories.map((row) => [row.id, row.publishedRevision?.names[0]?.name ?? null]),
    );
    const offerCounts = await tx.catalogOffer.groupBy({
      by: ['productId'],
      where: {
        marketId: market.marketId,
        sellerId,
        productId: { in: productIds },
        status: { not: 'deleted' },
      },
      _count: { _all: true },
    });
    const offersOf = new Map(offerCounts.map((row) => [row.productId, row._count._all]));
    return picked.map((row): OwnProductRow => {
      const shownId = shownRevisionOf(row);
      const revision = shownId === null ? undefined : revisionById.get(shownId);
      const draftName = draftNameIn(draftContentOf(row), locale);
      const draftImage = draftIds(draftContentOf(row), 'imageIds').find((imageId) =>
        cleanOf.has(`${row.id}/${imageId}`),
      );
      const categoryId = categoryOf(row);
      return {
        productId: row.id as Id<'Product'>,
        productCode: row.productCode,
        typeCode: row.typeCode,
        status: row.status as ProductStatus,
        name: row.workingCopy !== null ? draftName : (revision?.texts[0]?.name ?? null),
        draftName,
        primaryImageId: (draftImage ??
          revision?.images[0]?.imageId ??
          null) as Id<'ProductImage'> | null,
        categoryId: categoryId as Id<'Category'> | null,
        categoryName: categoryId === null ? null : (categoryName.get(categoryId) ?? null),
        offerCount: offersOf.get(row.id) ?? 0,
        pausedAt: row.pausedAt === null ? null : toInstant(row.pausedAt),
        hasPublishedRevision: row.publishedRevisionId !== null,
        hasPendingRevision: row.pendingRevisionId !== null,
        pendingSubmittedAt:
          row.pendingSubmittedAt === null ? null : toInstant(row.pendingSubmittedAt),
        lastChangedAt: toInstant(row.lastChangedAt),
        createdAt: toInstant(row.createdAt),
      };
    });
  }

  async listOffers(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: ListPage<'Offer'>,
  ): Promise<readonly Offer[]> {
    const rows = await this.prisma.tx(market).catalogOffer.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        status: { not: 'deleted' },
        ...(page.afterId === null ? {} : { id: { lt: page.afterId } }),
      },
      orderBy: { id: 'desc' },
      take: Math.min(page.limit, MAX_PAGE),
    });
    // Read-only projections for the list (no tags): never saved (I1).
    return rows.map((row) => offerFromRow(row));
  }

  async listOfferPage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
    order: { readonly sort: OwnOfferSort; readonly direction: OwnSortDirection },
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly Offer[]> {
    const key = order.sort === 'created' ? 'id' : order.sort === 'sku' ? 'sellerSku' : 'status';
    const rows = await this.prisma.tx(market).catalogOffer.findMany({
      where: offersWhere(market, sellerId, filter),
      // Ties break on the id in the same direction, so a page edge is exact.
      orderBy:
        key === 'id'
          ? [{ id: order.direction }]
          : [{ [key]: order.direction }, { id: order.direction }],
      skip: page.offset,
      take: Math.min(page.limit, MAX_PAGE + 1),
    });
    // Read-only projections for the list (no tags): never saved (I1).
    return rows.map((row) => offerFromRow(row));
  }

  async listOfferIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
    order: { readonly sort: OwnOfferSort; readonly direction: OwnSortDirection },
    limit: number,
  ): Promise<readonly Id<'Offer'>[]> {
    const key = order.sort === 'created' ? 'id' : order.sort === 'sku' ? 'sellerSku' : 'status';
    const rows = await this.prisma.tx(market).catalogOffer.findMany({
      where: offersWhere(market, sellerId, filter),
      orderBy:
        key === 'id'
          ? [{ id: order.direction }]
          : [{ [key]: order.direction }, { id: order.direction }],
      select: { id: true },
      take: limit,
    });
    return rows.map((row) => row.id as Id<'Offer'>);
  }

  async listOffersByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'Offer'>[],
  ): Promise<readonly Offer[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogOffer.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        status: { not: 'deleted' },
        id: { in: [...ids] },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row === undefined ? [] : [offerFromRow(row)];
    });
  }

  async countOffersByStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
  ) {
    const groups = await this.prisma.tx(market).catalogOffer.groupBy({
      by: ['status'],
      where: offersWhere(market, sellerId, { ...filter, statuses: OFFER_LIST_STATUSES }),
      _count: { _all: true },
    });
    const count = (status: string) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    return {
      draft: count('draft'),
      pendingFirstPublish: count('pending-first-publish'),
      changesNeeded: count('changes-needed'),
      published: count('published'),
    };
  }

  async offerStatusCounts(market: MarketContext, sellerId: Id<'Seller'>) {
    const groups = await this.prisma.tx(market).catalogOffer.groupBy({
      by: ['status'],
      where: { marketId: market.marketId, sellerId, status: { not: 'deleted' } },
      _count: { _all: true },
    });
    const count = (status: string) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    return {
      draft: count('draft'),
      pendingFirstPublish: count('pending-first-publish'),
      changesNeeded: count('changes-needed'),
      published: count('published'),
    };
  }

  async offerTotalsOfProduct(market: MarketContext, productId: Id<'Product'>) {
    const groups = await this.prisma.tx(market).catalogOffer.groupBy({
      by: ['sellerId'],
      where: { marketId: market.marketId, productId, status: { not: 'deleted' } },
      _count: { _all: true },
    });
    return {
      sellerCount: groups.length,
      offerCount: groups.reduce((sum, group) => sum + group._count._all, 0),
    };
  }

  async pendingReviewCount(market: MarketContext, filter: OfferQueueFilter = {}): Promise<number> {
    return this.prisma.tx(market).catalogOffer.count({ where: pendingOffersWhere(market, filter) });
  }

  async pendingQueueSellerIds(
    market: MarketContext,
    kinds: { readonly offers: boolean; readonly revisions: boolean },
    limit: number,
  ): Promise<readonly Id<'Seller'>[]> {
    const tx = this.prisma.tx(market);
    const found = new Set<string>();
    // GROUP BY over the queue rows only, with no ORDER BY or LIMIT (Sajad B1): an ordered,
    // limited group pulls the plan onto a (market_id, seller_id, ...) index of the whole table,
    // which never stops early while the queue has fewer sellers than the limit. Unordered, the
    // partial queue index picks the rows and a hash aggregate groups them; the few groups are
    // sorted and capped here. The work follows the queue's length, not the Market's Offers.
    if (kinds.offers) {
      const groups = await tx.catalogOffer.groupBy({
        by: ['sellerId'],
        where: { marketId: market.marketId, status: 'pending-first-publish' },
      });
      for (const group of groups) found.add(group.sellerId);
    }
    if (kinds.revisions) {
      const groups = await tx.catalogProduct.groupBy({
        by: ['ownerSellerId'],
        where: pendingRevisionsWhere(market, {}),
      });
      for (const group of groups) if (group.ownerSellerId !== null) found.add(group.ownerSellerId);
    }
    return [...found].sort().slice(0, limit) as Id<'Seller'>[];
  }

  async pendingRevisionCount(
    market: MarketContext,
    filter: RevisionQueueFilter = {},
  ): Promise<number> {
    return this.prisma.tx(market).catalogProduct.count({
      where: pendingRevisionsWhere(market, filter),
    });
  }

  async pendingQueuePositionAt(
    market: MarketContext,
    filters: {
      readonly offers: OfferQueueFilter | null;
      readonly revisions: RevisionQueueFilter | null;
    },
    rank: number,
    fromEnd: boolean,
  ): Promise<{ readonly submittedAt: Temporal.Instant; readonly id: string } | null> {
    const tx = this.prisma.tx(market);
    // With one kind its row is read alone. With both, their first `rank` positions (an instant and
    // an id each) are merged here: the queue's own length bounds them, not the Market's Offers.
    const single = filters.offers === null || filters.revisions === null;
    const direction = fromEnd ? ('desc' as const) : ('asc' as const);
    const window = single ? { skip: rank - 1, take: 1 } : { take: rank };
    const offers =
      filters.offers === null
        ? []
        : await tx.catalogOffer.findMany({
            where: pendingOffersWhere(market, filters.offers),
            orderBy: [{ submittedAt: direction }, { id: direction }],
            select: { id: true, submittedAt: true },
            ...window,
          });
    const revisions =
      filters.revisions === null
        ? []
        : await tx.catalogProduct.findMany({
            where: pendingRevisionsWhere(market, filters.revisions),
            orderBy: [{ pendingSubmittedAt: direction }, { id: direction }],
            select: { id: true, pendingSubmittedAt: true },
            ...window,
          });
    const positions = [
      ...offers.map((row) => ({ id: row.id, at: row.submittedAt?.getTime() ?? 0 })),
      ...revisions.map((row) => ({ id: row.id, at: row.pendingSubmittedAt?.getTime() ?? 0 })),
    ].sort((a, b) => (a.at - b.at || (a.id < b.id ? -1 : 1)) * (fromEnd ? -1 : 1));
    const found = positions[single ? 0 : rank - 1];
    return found === undefined
      ? null
      : { submittedAt: Temporal.Instant.fromEpochMilliseconds(found.at), id: found.id };
  }

  async listPendingRevisions(
    market: MarketContext,
    page: {
      readonly after: { readonly submittedAt: Temporal.Instant; readonly id: string } | null;
      readonly limit: number;
    },
    locale: string,
    filter: RevisionQueueFilter = {},
  ): Promise<readonly PendingRevisionRow[]> {
    const tx = this.prisma.tx(market);
    const cursor = page.after;
    const after =
      cursor === null
        ? {}
        : {
            OR: [
              { pendingSubmittedAt: { gt: new Date(cursor.submittedAt.epochMilliseconds) } },
              {
                pendingSubmittedAt: new Date(cursor.submittedAt.epochMilliseconds),
                id: { gt: cursor.id },
              },
            ],
          };
    const products = await tx.catalogProduct.findMany({
      where: { ...pendingRevisionsWhere(market, filter), ...after },
      orderBy: [{ pendingSubmittedAt: 'asc' }, { id: 'asc' }],
      take: Math.min(page.limit, MAX_PAGE),
    });
    const revisionIds = products.flatMap((row) =>
      row.pendingRevisionId === null ? [] : [row.pendingRevisionId],
    );
    if (revisionIds.length === 0) return [];
    const revisions = await tx.catalogProductRevision.findMany({
      where: { marketId: market.marketId, id: { in: revisionIds } },
      select: {
        id: true,
        revisionNo: true,
        sensitiveReasons: true,
        texts: { where: { locale }, select: { name: true } },
        images: { select: { imageId: true }, take: 1 },
        variants: { where: { gtin: { not: null } }, select: { gtin: true } },
      },
    });
    const byId = new Map(revisions.map((row) => [row.id, row]));
    return products.flatMap((row) => {
      const revision = row.pendingRevisionId === null ? undefined : byId.get(row.pendingRevisionId);
      if (
        revision === undefined ||
        row.ownerSellerId === null ||
        row.pendingSubmittedAt === null ||
        row.pendingRevisionId === null
      ) {
        return [];
      }
      return [
        {
          productId: row.id as Id<'Product'>,
          productVersion: row.version,
          sellerId: row.ownerSellerId as Id<'Seller'>,
          productCode: row.productCode,
          typeCode: row.typeCode,
          revisionId: row.pendingRevisionId as Id<'ProductRevision'>,
          revisionNo: revision.revisionNo,
          firstPublication: row.publishedRevisionId === null,
          sensitiveReasons: revision.sensitiveReasons,
          hasImages: revision.images.length > 0,
          variantGtins: revision.variants.flatMap((variant) =>
            variant.gtin === null ? [] : [variant.gtin],
          ),
          name: revision.texts[0]?.name ?? null,
          submittedAt: toInstant(row.pendingSubmittedAt),
        },
      ];
    });
  }

  async productLabels(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly ProductLabel[]> {
    if (productIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const products = await tx.catalogProduct.findMany({
      where: { marketId: market.marketId, id: { in: [...productIds].slice(0, MAX_PAGE) } },
      select: {
        id: true,
        productCode: true,
        typeCode: true,
        scope: true,
        status: true,
        pausedAt: true,
        publishedRevisionId: true,
        // One small subquery per call; the review queue and the export do not show the photo but
        // share this read (accepted, Sajad PR 1351).
        publishedRevision: {
          select: {
            images: {
              where: { image: { state: 'clean' } },
              orderBy: { position: 'asc' },
              take: 1,
              select: { imageId: true },
            },
          },
        },
      },
    });
    const revisionIds = products.flatMap((row) =>
      row.publishedRevisionId === null ? [] : [row.publishedRevisionId],
    );
    const texts =
      revisionIds.length === 0
        ? []
        : await tx.catalogProductRevisionText.findMany({
            where: { marketId: market.marketId, revisionId: { in: revisionIds }, locale },
            select: { revisionId: true, name: true },
          });
    const nameOf = new Map(texts.map((row) => [row.revisionId, row.name]));
    return products.map((row) => ({
      productId: row.id as Id<'Product'>,
      productCode: row.productCode,
      typeCode: row.typeCode,
      scope: row.scope === 'PLATFORM' ? 'PLATFORM' : 'SELLER',
      name: row.publishedRevisionId === null ? null : (nameOf.get(row.publishedRevisionId) ?? null),
      primaryImageId: thumbnailOf(row),
    }));
  }

  async sellUnitsOf(
    market: MarketContext,
    offerId: Id<'Offer'>,
  ): Promise<readonly OwnOfferSellUnitView[]> {
    return await this.prisma.tx(market).catalogOfferSellUnit.findMany({
      where: { marketId: market.marketId, offerId },
      select: { variantId: true, variantSku: true, selling: true },
      orderBy: { variantId: 'asc' },
    });
  }

  async findWorkingCopies(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<readonly WorkingCopy[]> {
    if (productIds.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogProductWorkingCopy.findMany({
      where: { marketId: market.marketId, productId: { in: [...productIds].slice(0, MAX_PAGE) } },
    });
    return rows.map((row) => ({
      productId: row.productId as Id<'Product'>,
      content: row.content as Record<string, unknown>,
      contentSchemaVersion: row.contentSchemaVersion,
      baseRevisionId: row.baseRevisionId as Id<'ProductRevision'> | null,
      lastSavedAt: toInstant(row.lastSavedAt),
      lastSavedByAccountId: row.lastSavedByAccountId as Id<'Account'>,
    }));
  }

  async productForm(market: MarketContext, familyCode: string): Promise<ProductForm> {
    const tx = this.prisma.tx(market);
    const family = await tx.catalogAttributeFamily.findFirst({
      where: { marketId: market.marketId, code: familyCode, status: 'active' },
      include: { publishedRevision: true },
    });
    const groups = (family?.publishedRevision?.groups ?? []) as unknown as FamilyGroup[];
    const entries = groups.flatMap((group) => group.attributes);
    const rows =
      entries.length === 0
        ? []
        : await tx.catalogAttributeDefinition.findMany({
            where: {
              marketId: market.marketId,
              status: 'active',
              code: { in: entries.map((entry) => entry.code) },
            },
            include: { publishedRevision: { include: { options: true } } },
          });
    const byCode = new Map(rows.map((row) => [row.code, row]));
    const fields: ProductFormField[] = [];
    for (const entry of entries) {
      const row = byCode.get(entry.code);
      const published = row?.publishedRevision;
      if (row === undefined || published === null || published === undefined) continue;
      const bounds = published.bounds as {
        maxLength?: number;
        min?: number;
        max?: number;
        measure?: MeasureSettings;
      };
      fields.push({
        code: row.code,
        dataType: row.dataType,
        localizable: row.localizable,
        required: entry.required,
        isVariantOption: published.isVariantOption,
        bounds: {
          ...(bounds.maxLength === undefined ? {} : { maxLength: bounds.maxLength }),
          ...(bounds.min === undefined ? {} : { min: bounds.min }),
          ...(bounds.max === undefined ? {} : { max: bounds.max }),
        },
        ...(row.dataType === 'measure' && bounds.measure !== undefined
          ? { measure: bounds.measure }
          : {}),
        names: published.names as Record<string, string>,
        options: published.options
          .filter((option) => option.active)
          .sort((a, b) => a.position - b.position)
          .map((option) => ({
            code: option.optionCode,
            labels: option.labels as Record<string, string>,
          })),
      });
    }
    return { fields, categories: await this.productCategories(market) };
  }

  async productCategories(market: MarketContext): Promise<readonly ProductFormCategory[]> {
    const categories = await this.prisma.tx(market).catalogPlatformCategory.findMany({
      where: { marketId: market.marketId, status: 'active', publishedRevisionId: { not: null } },
      include: { publishedRevision: { include: { names: true } } },
      orderBy: { slug: 'asc' },
    });
    const { defaultOf: taxDefaultOf } = await readTaxDefaultsFrom(
      this.prisma,
      market,
      this.policy.taxCategoryCodes(market),
    );
    return categories.map((row) => ({
      categoryId: row.id,
      parentId: row.parentId,
      taxCategoryCode: taxDefaultOf(row.id),
      names: Object.fromEntries(
        (row.publishedRevision?.names ?? []).map((entry) => [entry.locale, entry.name]),
      ),
    }));
  }
}
