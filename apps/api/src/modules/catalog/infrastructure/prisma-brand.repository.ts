import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { BrandTextRecord } from '../application/ports/brand.reader';
import type { BrandRepository } from '../application/ports/brand.repository';
import {
  Brand,
  brandNameKey,
  brandValueOf,
  sameBrandSpelling,
  type BrandState,
  type BrandStatus,
} from '../domain/brand';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** The unique indexes the repository maps to a domain refusal. */
const UNIQUE_SLUG = 'brands_slug_key';

type BrandRow = Prisma.CatalogBrandGetPayload<object>;

/** A stored brand row as the state of the aggregate. */
export function brandStateOf(row: BrandRow): BrandState {
  return {
    id: row.id as Id<'Brand'>,
    slug: row.slug,
    name: row.name,
    nameKey: row.nameKey,
    logoImageId: row.logoImageId,
    logoAlt: row.logoAlt,
    headerImageId: row.headerImageId,
    headerFocus: { x: row.headerFocusX, y: row.headerFocusY },
    summary: row.summary,
    summaryLocale: row.summaryLocale,
    summaryChangedAt: row.summaryChangedAt === null ? null : toInstant(row.summaryChangedAt),
    seo: { title: row.seoTitle, description: row.seoDescription, noindex: row.seoNoindex },
    originCountry: row.originCountry,
    status: row.status as BrandStatus,
    proposedBySellerId: row.proposedBySellerId as Id<'Seller'> | null,
    approvedBy: row.approvedBy as Id<'Account'> | null,
    mergedIntoId: row.mergedIntoId as Id<'Brand'> | null,
    archiveReason: row.archiveReason,
    createdAt: toInstant(row.createdAt),
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  };
}

/** A stored translation row. */
export function brandTextOf(row: Prisma.CatalogBrandTextGetPayload<object>): BrandTextRecord {
  return {
    locale: row.locale,
    summary: row.summary,
    sourceFingerprint: row.sourceFingerprint,
    updatedAt: toInstant(row.updatedAt),
    updatedBy: row.updatedBy as Id<'Account'>,
  };
}

/**
 * {@link BrandRepository} on `catalog.brands`, `brand_texts`, `brand_aliases`, `brand_merge_candidates` and the
 * `brand_id` column of `catalog.products`. The three brand models are exempt from the market scope
 * (they are shared by every Market), so their statements carry no `marketId`; the products
 * statements carry the unit's. Every statement runs through `PrismaService.tx(market)`; writes are
 * single statements, never nested. No brand is ever deleted: the database refuses it.
 */
/** Rows read per page while linking products to a new alias, and the most read in one save. */
const LINK_PAGE_ROWS = 500;
const LINK_SCAN_ROWS = 20_000;
/** Products unlinked per statement when a brand is archived. */
const UNLINK_PAGE_ROWS = 500;
/** Archived brands read per statement by the release job. */
const BRAND_ID_PAGE = 1000;

export class PrismaBrandRepository implements BrandRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: { next<K extends string>(): Id<K> },
  ) {}

  async add(market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null> {
    const state = brand.state;
    try {
      await this.prisma.tx(market).catalogBrand.create({
        data: {
          id: state.id,
          slug: state.slug,
          name: state.name,
          nameKey: state.nameKey,
          logoImageId: state.logoImageId,
          logoAlt: state.logoAlt,
          headerImageId: state.headerImageId,
          headerFocusX: state.headerFocus.x,
          headerFocusY: state.headerFocus.y,
          summary: state.summary,
          summaryLocale: state.summaryLocale,
          summaryChangedAt: state.summaryChangedAt === null ? null : toDate(state.summaryChangedAt),
          seoTitle: state.seo.title,
          seoDescription: state.seo.description,
          seoNoindex: state.seo.noindex,
          originCountry: state.originCountry,
          status: state.status,
          proposedBySellerId: state.proposedBySellerId,
          approvedBy: state.approvedBy,
          mergedIntoId: state.mergedIntoId,
          archiveReason: state.archiveReason,
          createdAt: toDate(state.createdAt),
          updatedAt: toDate(state.updatedAt),
          version: state.version,
        },
        select: { id: true },
      });
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === UNIQUE_SLUG) return 'brand.slug-taken';
      throw error;
    }
    return null;
  }

  async findById(market: MarketContext, id: Id<'Brand'>): Promise<Brand | null> {
    const row = await this.prisma.tx(market).catalogBrand.findFirst({ where: { id } });
    return row === null ? null : Brand.restore(brandStateOf(row));
  }

  async findBySlug(market: MarketContext, slug: string): Promise<Brand | null> {
    const row = await this.prisma.tx(market).catalogBrand.findFirst({ where: { slug } });
    return row === null ? null : Brand.restore(brandStateOf(row));
  }

  async save(market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null> {
    const state = brand.state;
    const expected = brand.persistedVersion;
    if (expected === null) throw new Error('save: the brand was never stored; use add');
    if (!brand.hasChanges) return null;
    try {
      const { count } = await this.prisma.tx(market).catalogBrand.updateMany({
        where: { id: state.id, version: expected },
        data: {
          slug: state.slug,
          name: state.name,
          nameKey: state.nameKey,
          logoImageId: state.logoImageId,
          logoAlt: state.logoAlt,
          headerImageId: state.headerImageId,
          headerFocusX: state.headerFocus.x,
          headerFocusY: state.headerFocus.y,
          summary: state.summary,
          summaryChangedAt: state.summaryChangedAt === null ? null : toDate(state.summaryChangedAt),
          seoTitle: state.seo.title,
          seoDescription: state.seo.description,
          seoNoindex: state.seo.noindex,
          originCountry: state.originCountry,
          status: state.status,
          approvedBy: state.approvedBy,
          mergedIntoId: state.mergedIntoId,
          archiveReason: state.archiveReason,
          updatedAt: toDate(state.updatedAt),
          version: state.version,
        },
      });
      if (count !== 1) throw new StaleAggregateError('brand', state.id);
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === UNIQUE_SLUG) return 'brand.slug-taken';
      throw error;
    }
    return null;
  }

  async slugTaken(market: MarketContext, slug: string): Promise<boolean> {
    const row = await this.prisma
      .tx(market)
      .catalogBrand.findFirst({ where: { slug }, select: { id: true } });
    return row !== null;
  }

  async similarTo(
    market: MarketContext,
    input: { readonly name: string; readonly nameKey: string; readonly limit: number },
  ): Promise<readonly BrandState[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: {
        status: { not: 'archived' },
        OR: [
          { nameKey: input.nameKey },
          { aliases: { some: { alias: { equals: input.name, mode: 'insensitive' } } } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: input.limit,
    });
    return rows.map(brandStateOf);
  }

  async spellingOwners(
    market: MarketContext,
    spelling: string,
    limit: number,
  ): Promise<readonly BrandState[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: {
        status: { not: 'archived' },
        OR: [
          { name: { equals: spelling, mode: 'insensitive' } },
          { aliases: { some: { alias: { equals: spelling, mode: 'insensitive' } } } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(brandStateOf);
  }

  async aliasesOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).catalogBrandAlias.findMany({
      where: { brandId },
      orderBy: [{ alias: 'asc' }],
      select: { alias: true },
    });
    return rows.map((row) => row.alias);
  }

  async textsOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly BrandTextRecord[]> {
    const rows = await this.prisma.tx(market).catalogBrandText.findMany({
      where: { brandId },
      orderBy: { locale: 'asc' },
    });
    return rows.map(brandTextOf);
  }

  async saveText(
    market: MarketContext,
    brandId: Id<'Brand'>,
    text: BrandTextRecord,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const data = {
      summary: text.summary,
      sourceFingerprint: text.sourceFingerprint,
      updatedAt: toDate(text.updatedAt),
      updatedBy: text.updatedBy,
    };
    // The save holds the brand's row lock (its version was written first), so no other save of the
    // same brand can add the row between these two statements.
    const { count } = await tx.catalogBrandText.updateMany({
      where: { brandId, locale: text.locale },
      data,
    });
    if (count === 0) {
      await tx.catalogBrandText.create({
        data: { brandId, locale: text.locale, ...data },
        select: { locale: true },
      });
    }
  }

  async removeTexts(
    market: MarketContext,
    brandId: Id<'Brand'>,
    locales: readonly string[],
  ): Promise<void> {
    if (locales.length === 0) return;
    await this.prisma
      .tx(market)
      .catalogBrandText.deleteMany({ where: { brandId, locale: { in: [...locales] } } });
  }

  async openProposalCount(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    return this.prisma
      .tx(market)
      .catalogBrand.count({ where: { proposedBySellerId: sellerId, status: 'draft' } });
  }

  async addAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
    now: Temporal.Instant,
  ): Promise<readonly string[]> {
    // One statement per spelling, so the answer says which were new: a spelling held already (the
    // unique index on lower(alias)) is skipped without an error.
    const tx = this.prisma.tx(market);
    const added: string[] = [];
    const seen: string[] = [];
    for (const alias of aliases) {
      if (seen.some((other) => sameBrandSpelling(other, alias))) continue;
      seen.push(alias);
      const { count } = await tx.catalogBrandAlias.createMany({
        data: [{ id: this.ids.next<'BrandAlias'>(), brandId, alias, createdAt: toDate(now) }],
        skipDuplicates: true,
      });
      if (count === 1) added.push(alias);
    }
    return added;
  }

  async spellingHolders(
    market: MarketContext,
    spelling: string,
    except: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandState[]> {
    const rows = await this.prisma.tx(market).catalogBrand.findMany({
      where: {
        id: { not: except },
        OR: [
          { status: { not: 'archived' }, name: { equals: spelling, mode: 'insensitive' } },
          { aliases: { some: { alias: { equals: spelling, mode: 'insensitive' } } } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(brandStateOf);
  }

  async removeAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number> {
    if (aliases.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogBrandAlias.deleteMany({
      where: { brandId, alias: { in: [...aliases] } },
    });
    return count;
  }

  async linkUnbranded(
    market: MarketContext,
    brandId: Id<'Brand'>,
    spellings: readonly string[],
    limit: number,
  ): Promise<{ readonly linked: number; readonly more: boolean; readonly ids: readonly string[] }> {
    if (spellings.length === 0) return { linked: 0, more: false, ids: [] };
    const tx = this.prisma.tx(market);
    // The JSON filter narrows the rows: a published `brand` text that contains the longest word of
    // a spelling, any case (the stored text is as typed, so its spaces may differ). The exact match,
    // after the same tidying a publish applies, is decided here.
    const words = [
      ...new Set(
        spellings.map((spelling) =>
          spelling
            .split(/\s+/u)
            .reduce((longest, word) => (word.length > longest.length ? word : longest), ''),
        ),
      ),
    ].filter((word) => word !== '');
    // Read in pages by id: a short word can match many texts that are not the spelling, so one
    // page of `limit` rows could hold none of the real matches. The scan stops at `limit` matches
    // or after LINK_SCAN_ROWS rows; either way `more` says the next save may link more.
    const ids: string[] = [];
    let after: string | null = null;
    let scanned = 0;
    let more = false;
    for (;;) {
      const page: readonly {
        readonly id: string;
        readonly publishedRevision: { readonly attributeValues: unknown } | null;
      }[] = await tx.catalogProduct.findMany({
        where: {
          marketId: market.marketId,
          brandId: null,
          publishedRevisionId: { not: null },
          ...(after === null ? {} : { id: { gt: after } }),
          OR: words.map((word) => ({
            publishedRevision: {
              attributeValues: { path: ['brand'], string_contains: word, mode: 'insensitive' },
            },
          })),
        },
        orderBy: { id: 'asc' },
        take: LINK_PAGE_ROWS,
        select: { id: true, publishedRevision: { select: { attributeValues: true } } },
      });
      for (const row of page) {
        const values = row.publishedRevision?.attributeValues;
        const text =
          typeof values === 'object' && values !== null && !Array.isArray(values)
            ? brandValueOf(values as Record<string, unknown>)
            : null;
        if (text !== null && spellings.some((spelling) => sameBrandSpelling(spelling, text))) {
          if (ids.length === limit) {
            more = true;
            break;
          }
          ids.push(row.id);
        }
      }
      scanned += page.length;
      if (more || page.length < LINK_PAGE_ROWS) break;
      if (scanned >= LINK_SCAN_ROWS) {
        more = true;
        break;
      }
      after = page[page.length - 1]!.id;
    }
    if (ids.length === 0) return { linked: 0, more, ids: [] };
    // Only the rows still without a brand change; read back which, so the caller knows them.
    const still = await tx.catalogProduct.findMany({
      where: { marketId: market.marketId, id: { in: ids }, brandId: null },
      select: { id: true },
    });
    const linkedIds = still.map((row) => row.id);
    if (linkedIds.length === 0) return { linked: 0, more, ids: [] };
    const { count } = await tx.catalogProduct.updateMany({
      where: { marketId: market.marketId, id: { in: linkedIds }, brandId: null },
      data: { brandId },
    });
    return { linked: count, more, ids: linkedIds };
  }

  async unbrandedTexts(
    market: MarketContext,
    spellings: readonly string[],
  ): Promise<readonly { readonly text: string; readonly count: number }[]> {
    const keys = [...new Set(spellings.map(brandNameKey))].filter((key) => key !== '');
    if (keys.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandText'],
      where: {
        marketId: market.marketId,
        brandId: null,
        publishedRevisionId: { not: null },
        brandTextKey: { in: keys },
      },
      _count: { _all: true },
    });
    return rows.flatMap((row) =>
      row.brandText === null ? [] : [{ text: row.brandText, count: row._count._all }],
    );
  }

  async setAliasesAside(
    market: MarketContext,
    brandId: Id<'Brand'>,
    now: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogBrandAlias.findMany({ where: { brandId } });
    if (rows.length === 0) return 0;
    await tx.catalogBrandArchivedAlias.createMany({
      data: rows.map((row) => ({
        id: row.id,
        brandId,
        alias: row.alias,
        createdAt: row.createdAt,
        archivedAt: toDate(now),
      })),
    });
    const { count } = await tx.catalogBrandAlias.deleteMany({
      where: { brandId, id: { in: rows.map((row) => row.id) } },
    });
    if (count !== rows.length) throw new StaleAggregateError('brand', brandId);
    return count;
  }

  async asideAliasesOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).catalogBrandArchivedAlias.findMany({
      where: { brandId },
      orderBy: [{ alias: 'asc' }],
      select: { alias: true },
    });
    return rows.map((row) => row.alias);
  }

  async takeAsideAliases(
    market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly only?: readonly string[];
    },
  ): Promise<{ readonly moved: number; readonly taken: number }> {
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogBrandArchivedAlias.findMany({
      where: {
        brandId: input.from,
        ...(input.only === undefined ? {} : { alias: { in: [...input.only] } }),
      },
    });
    if (rows.length === 0) return { moved: 0, taken: 0 };
    const { count } = await tx.catalogBrandAlias.createMany({
      data: rows.map((row) => ({
        id: row.id,
        brandId: input.to,
        alias: row.alias,
        createdAt: row.createdAt,
      })),
      skipDuplicates: true,
    });
    await tx.catalogBrandArchivedAlias.deleteMany({
      where: { brandId: input.from, id: { in: rows.map((row) => row.id) } },
    });
    return { moved: count, taken: rows.length - count };
  }

  async dropAsideAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number> {
    if (aliases.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogBrandArchivedAlias.deleteMany({
      where: { brandId, alias: { in: [...aliases] } },
    });
    return count;
  }

  async unlinkProducts(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<number> {
    let unlinked = 0;
    while (unlinked < limit) {
      const page = Math.min(UNLINK_PAGE_ROWS, limit - unlinked);
      const count = await this.#unlinkPage(market, [brandId], page);
      unlinked += count;
      if (count < page) break;
    }
    return unlinked;
  }

  async releaseArchivedProducts(market: MarketContext, limit: number): Promise<number> {
    const tx = this.prisma.tx(market);
    // The archived brands first (a small set), then their products by the (market_id, brand_id)
    // index: this Market's other products are never read.
    let released = 0;
    let after: string | null = null;
    while (released < limit) {
      const page: { id: string }[] = await tx.catalogBrand.findMany({
        where: {
          status: 'archived',
          mergedIntoId: null,
          ...(after === null ? {} : { id: { gt: after } }),
        },
        orderBy: { id: 'asc' },
        take: BRAND_ID_PAGE,
        select: { id: true },
      });
      const last = page.at(-1);
      if (last === undefined) break;
      after = last.id;
      released += await this.#unlinkPage(
        market,
        page.map((row) => row.id),
        limit - released,
      );
      if (page.length < BRAND_ID_PAGE) break;
    }
    return released;
  }

  /** Clears the brand of at most `limit` of this Market's products that point at these brands. */
  async #unlinkPage(
    market: MarketContext,
    brandIds: readonly string[],
    limit: number,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, brandId: { in: [...brandIds] } };
    const rows = await tx.catalogProduct.findMany({
      where,
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    });
    if (rows.length === 0) return 0;
    await tx.catalogProduct.updateMany({
      where: { ...where, id: { in: rows.map((row) => row.id) } },
      data: { brandId: null },
    });
    return rows.length;
  }

  async unlinkedByKeys(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<{ readonly products: number; readonly names: number }> {
    if (nameKeys.length === 0) return { products: 0, names: 0 };
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandTextKey'],
      where: {
        marketId: market.marketId,
        status: 'published',
        brandId: null,
        brandTextKey: { in: [...nameKeys] },
      },
      _count: { _all: true },
    });
    return { products: rows.reduce((sum, row) => sum + row._count._all, 0), names: rows.length };
  }

  async moveAliases(market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<void> {
    await this.prisma
      .tx(market)
      .catalogBrandAlias.updateMany({ where: { brandId: from }, data: { brandId: to } });
  }

  async moveProducts(market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<number> {
    const { count } = await this.prisma.tx(market).catalogProduct.updateMany({
      where: { marketId: market.marketId, brandId: from },
      data: { brandId: to },
    });
    return count;
  }

  async resolveMerged(
    market: MarketContext,
    input: {
      readonly sources: readonly Id<'Brand'>[];
      readonly target: Id<'Brand'>;
      readonly accountId: Id<'Account'>;
      readonly now: Temporal.Instant;
    },
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const outcome = {
      status: 'resolved',
      resolution: 'merged',
      resolvedAt: toDate(input.now),
      resolvedBy: input.accountId,
    };
    await tx.catalogBrandMergeCandidate.updateMany({
      where: { brandId: { in: [...input.sources] }, status: 'open' },
      data: outcome,
    });
    // The target's own row settles when nobody else in its group is left to decide about.
    const own = await tx.catalogBrandMergeCandidate.findFirst({
      where: { brandId: input.target, status: 'open' },
      select: { groupKey: true },
    });
    if (own === null) return;
    const others = await tx.catalogBrandMergeCandidate.count({
      where: { groupKey: own.groupKey, status: 'open', brandId: { not: input.target } },
    });
    if (others === 0) {
      await tx.catalogBrandMergeCandidate.updateMany({
        where: { brandId: input.target, status: 'open' },
        data: outcome,
      });
    }
  }

  async dismissGroup(
    market: MarketContext,
    input: {
      readonly groupKey: string;
      readonly accountId: Id<'Account'>;
      readonly now: Temporal.Instant;
    },
  ): Promise<readonly Id<'Brand'>[]> {
    const rows = await this.prisma.tx(market).catalogBrandMergeCandidate.findMany({
      where: { groupKey: input.groupKey, status: 'open' },
      select: { brandId: true },
      orderBy: { brandId: 'asc' },
    });
    await this.prisma.tx(market).catalogBrandMergeCandidate.updateMany({
      where: { groupKey: input.groupKey, status: 'open' },
      data: {
        status: 'resolved',
        resolution: 'kept-separate',
        resolvedAt: toDate(input.now),
        resolvedBy: input.accountId,
      },
    });
    return rows.map((row) => row.brandId as Id<'Brand'>);
  }
}
