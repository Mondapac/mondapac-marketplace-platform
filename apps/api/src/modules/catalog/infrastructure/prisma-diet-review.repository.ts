import { Temporal } from '@mondapac/shared-kernel';
import type { AttributeValues, Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { instantRangeWhere } from '../../../platform/list-query';
import { likeLiteral } from './like-literal';
import type {
  DietReportRepository,
  FoodVerificationRepository,
  DietReviewFilter,
  DietReviewPage,
  DietReviewProductFacts,
  DietReviewRepository,
  DietReviewSource,
  DietReviewSourceReader,
} from '../application/ports/diet-review';
import {
  DietReview,
  type DietReviewDecision,
  type DietReviewReason,
  type DietReviewRejectReason,
  type DietReviewStatus,
} from '../domain/diet-review';
import type { FoodVerificationSource, FoodVerificationState } from '../domain/food-verification';
import {
  isDietReportReason,
  NO_DIET_REPORTS,
  validDietReport,
  type DietReport,
  type DietReportSummary,
} from '../domain/diet-report';

type Row = Prisma.CatalogProductDietReviewGetPayload<object>;

/** The partial unique of the open row (one `open` row per product). */
const OPEN_ROW_KEY = 'product_diet_reviews_open_product_key';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

function reviewOf(row: Row): DietReview {
  return DietReview.restore({
    id: row.id as Id<'DietReview'>,
    marketId: row.marketId as MarketId,
    productId: row.productId as Id<'Product'>,
    ownerSellerId: row.ownerSellerId as Id<'Seller'> | null,
    revisionId: row.revisionId as Id<'ProductRevision'>,
    factsHash: row.factsHash,
    status: row.status as DietReviewStatus,
    reasons: Object.freeze([...row.reasons]) as readonly DietReviewReason[],
    openedAt: toInstant(row.openedAt),
    updatedAt: toInstant(row.updatedAt),
    decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
    decidedByAccountId: row.decidedByAccountId as Id<'Account'> | null,
    rejectReason: row.rejectReason as DietReviewRejectReason | null,
    note: row.note,
    version: row.version,
  });
}

/**
 * {@link DietReviewRepository} over Prisma, in the caller's unit. Every `where` leads with the
 * caller's Market. A change is one conditional update on the version read, so two deciders cannot
 * both win; the guard trigger refuses any other change of a decided row and every DELETE.
 */
export class PrismaDietReviewRepository implements DietReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, review: DietReview): Promise<void> {
    const state = review.state;
    if (!review.isNew) throw new Error('insert: the row is already stored');
    if (state.marketId !== market.marketId) throw new Error('insert: the row is of another Market');
    try {
      await this.prisma.tx(market).catalogProductDietReview.create({
        data: {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          productId: state.productId,
          ownerSellerId: state.ownerSellerId,
          revisionId: state.revisionId,
          factsHash: state.factsHash,
          status: state.status,
          reasons: [...state.reasons],
          openedAt: toDate(state.openedAt),
          updatedAt: toDate(state.updatedAt),
          version: state.version,
        },
        select: { id: true },
      });
    } catch (error) {
      // Another unit opened a row for this product first: the caller asks again.
      if (this.prisma.violatedConstraint(error) === OPEN_ROW_KEY) {
        throw new StaleAggregateError('diet-review', state.productId);
      }
      throw error;
    }
  }

  async save(market: MarketContext, review: DietReview): Promise<boolean> {
    const state = review.state;
    if (state.version === review.loadedVersion) throw new Error('save: nothing changed');
    const { count } = await this.prisma.tx(market).catalogProductDietReview.updateMany({
      where: { marketId: market.marketId, id: state.id, version: review.loadedVersion },
      data: {
        status: state.status,
        reasons: [...state.reasons],
        updatedAt: toDate(state.updatedAt),
        decidedAt: state.decidedAt === null ? null : toDate(state.decidedAt),
        decidedByAccountId: state.decidedByAccountId,
        rejectReason: state.rejectReason,
        note: state.note,
        version: state.version,
      },
    });
    return count === 1;
  }

  async findOpenByProduct(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<DietReview | null> {
    const row = await this.prisma.tx(market).catalogProductDietReview.findFirst({
      where: { marketId: market.marketId, productId, status: 'open' },
    });
    return row === null ? null : reviewOf(row);
  }

  async findById(market: MarketContext, id: Id<'DietReview'>): Promise<DietReview | null> {
    const row = await this.prisma.tx(market).catalogProductDietReview.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : reviewOf(row);
  }

  async findManyByIds(
    market: MarketContext,
    ids: readonly Id<'DietReview'>[],
  ): Promise<readonly DietReview[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogProductDietReview.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(reviewOf);
  }

  async latestDecision(
    market: MarketContext,
    productId: Id<'Product'>,
    factsHash: string,
  ): Promise<DietReviewDecision | null> {
    const row = await this.prisma.tx(market).catalogProductDietReview.findFirst({
      where: {
        marketId: market.marketId,
        productId,
        factsHash,
        status: { in: ['approved', 'rejected'] },
      },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      select: { status: true },
    });
    return row === null ? null : (row.status as DietReviewDecision);
  }

  async list(
    market: MarketContext,
    page: DietReviewPage,
    filter: DietReviewFilter,
  ): Promise<readonly DietReview[]> {
    const rows = await this.prisma.tx(market).catalogProductDietReview.findMany({
      where: listWhere(market, filter),
      orderBy:
        // The open tab has no decision time: it is always in the opened order.
        page.sort === 'decided' && filter.status !== 'open'
          ? [
              // A status tab has decided_at all null (open) or all set, so the plain order lets
              // `product_diet_reviews_decided_idx` serve it; "All" puts open rows last.
              filter.status === undefined
                ? { decidedAt: { sort: page.direction, nulls: 'last' as const } }
                : { decidedAt: page.direction },
              { openedAt: page.direction },
              { id: page.direction },
            ]
          : [{ openedAt: page.direction }, { id: page.direction }],
      ...(page.offset === 0 ? {} : { skip: page.offset }),
      take: page.limit,
    });
    return rows.map(reviewOf);
  }

  async count(market: MarketContext, filter: DietReviewFilter): Promise<number> {
    return this.prisma.tx(market).catalogProductDietReview.count({
      where: listWhere(market, filter),
    });
  }

  async sellerIds(
    market: MarketContext,
    status: DietReviewStatus | undefined,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]> {
    // GROUP BY without ORDER BY/LIMIT, so the status index picks the rows (as the other review
    // queues' seller options); sorted and capped here.
    const groups = await this.prisma.tx(market).catalogProductDietReview.groupBy({
      by: ['ownerSellerId'],
      where: {
        marketId: market.marketId,
        ownerSellerId: { not: null },
        ...(status === undefined ? {} : { status }),
      },
    });
    return groups
      .flatMap((group) => (group.ownerSellerId === null ? [] : [group.ownerSellerId]))
      .sort()
      .slice(0, limit) as Id<'Seller'>[];
  }
}

/**
 * The `where` of the list and its count, so both keep the same rows. The text search (`q`) is the
 * product's code, its published name in the Market default locale (relation filters on catalog's
 * own tables, as the other review queues; see review-queue-search.ts for the expected plan) or a
 * store the sellers module matched.
 */
function listWhere(market: MarketContext, filter: DietReviewFilter) {
  const and: Prisma.CatalogProductDietReviewWhereInput[] = [];
  const opened = instantRangeWhere({
    from: filter.openedFrom ?? null,
    to: filter.openedTo ?? null,
  });
  if (opened !== undefined) and.push({ openedAt: opened });
  if (filter.search !== undefined) {
    const part = { contains: likeLiteral(filter.search.text), mode: 'insensitive' as const };
    and.push({
      OR: [
        { product: { is: { productCode: part } } },
        {
          product: {
            is: {
              publishedRevision: {
                is: { texts: { some: { locale: filter.search.locale, name: part } } },
              },
            },
          },
        },
        ...(filter.search.sellerIds.length === 0
          ? []
          : [{ ownerSellerId: { in: [...filter.search.sellerIds] } }]),
      ],
    });
  }
  return {
    ...(and.length === 0 ? {} : { AND: and }),
    marketId: market.marketId,
    ...(filter.status === undefined ? {} : { status: filter.status }),
    ...(filter.scope === undefined
      ? {}
      : { ownerSellerId: filter.scope === 'platform' ? null : { not: null } }),
    // A seller is a SELLER scope, so the seller wins over `scope`.
    ...(filter.sellerId === undefined ? {} : { ownerSellerId: filter.sellerId }),
    ...(filter.reasons === undefined || filter.reasons.length === 0
      ? {}
      : { reasons: { hasSome: [...filter.reasons] } }),
  } satisfies Prisma.CatalogProductDietReviewWhereInput;
}

const valuesOf = (value: unknown): AttributeValues | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as AttributeValues)
    : null;

/**
 * {@link DietReviewSourceReader} over Prisma, in the caller's unit: catalog's own products,
 * revisions and texts, one statement each, no join.
 */
export class PrismaDietReviewSourceReader implements DietReviewSourceReader {
  constructor(private readonly prisma: PrismaService) {}

  async published(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<DietReviewSource | null> {
    const tx = this.prisma.tx(market);
    const product = await tx.catalogProduct.findFirst({
      where: { marketId: market.marketId, id: productId },
      select: { id: true, ownerSellerId: true, publishedRevisionId: true },
    });
    if (product === null || product.publishedRevisionId === null) return null;
    const revision = await tx.catalogProductRevision.findFirst({
      where: { marketId: market.marketId, id: product.publishedRevisionId },
      select: { id: true, attributeValues: true },
    });
    if (revision === null) return null;
    return {
      productId: product.id as Id<'Product'>,
      ownerSellerId: product.ownerSellerId as Id<'Seller'> | null,
      revisionId: revision.id as Id<'ProductRevision'>,
      attributeValues: valuesOf(revision.attributeValues) ?? {},
    };
  }

  async rowFacts(
    market: MarketContext,
    rows: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
    locale: string,
  ): Promise<ReadonlyMap<Id<'ProductRevision'>, DietReviewProductFacts>> {
    const result = new Map<Id<'ProductRevision'>, DietReviewProductFacts>();
    if (rows.length === 0) return result;
    const tx = this.prisma.tx(market);
    const productIds = [...new Set(rows.map((row) => row.productId))];
    const revisionIds = [...new Set(rows.map((row) => row.revisionId))];
    const [products, revisions] = await Promise.all([
      tx.catalogProduct.findMany({
        where: { marketId: market.marketId, id: { in: productIds } },
        select: { id: true, productCode: true, publishedRevisionId: true },
      }),
      tx.catalogProductRevision.findMany({
        where: { marketId: market.marketId, id: { in: revisionIds } },
        select: {
          id: true,
          attributeValues: true,
          authorAccountId: true,
          actingAdminAccountId: true,
        },
      }),
    ]);
    // The name is the product's published one (what a buyer sees now).
    const published = products.flatMap((product) =>
      product.publishedRevisionId === null ? [] : [product.publishedRevisionId],
    );
    const texts =
      published.length === 0
        ? []
        : await tx.catalogProductRevisionText.findMany({
            where: { marketId: market.marketId, revisionId: { in: published }, locale },
            select: { revisionId: true, name: true },
          });
    const nameByRevision = new Map(texts.map((text) => [text.revisionId, text.name]));
    const productById = new Map(products.map((product) => [product.id, product]));
    const revisionById = new Map(revisions.map((revision) => [revision.id, revision]));
    for (const row of rows) {
      const product = productById.get(row.productId);
      const revision = revisionById.get(row.revisionId);
      if (product === undefined) continue;
      result.set(row.revisionId, {
        productCode: product.productCode,
        name:
          product.publishedRevisionId === null
            ? null
            : (nameByRevision.get(product.publishedRevisionId) ?? null),
        attributeValues: revision === undefined ? null : valuesOf(revision.attributeValues),
        authorAccountIds:
          revision === undefined
            ? null
            : ([revision.authorAccountId, revision.actingAdminAccountId].filter(
                (id): id is string => id !== null,
              ) as Id<'Account'>[]),
      });
    }
    return result;
  }
}

/**
 * {@link FoodVerificationRepository} over Prisma, in the caller's unit. Every `where` leads with the
 * caller's Market; a write is an insert (version 1) or one conditional update on the version.
 */
export class PrismaFoodVerificationRepository implements FoodVerificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<FoodVerificationState | null> {
    const row = await this.prisma.tx(market).catalogProductFoodVerification.findFirst({
      where: { marketId: market.marketId, productId },
    });
    if (row === null) return null;
    return {
      marketId: row.marketId as MarketId,
      productId: row.productId as Id<'Product'>,
      factsHash: row.factsHash,
      verifiedAt: toInstant(row.verifiedAt),
      source: row.source as FoodVerificationSource,
      accountId: row.accountId as Id<'Account'> | null,
      remindedAt: row.remindedAt === null ? null : toInstant(row.remindedAt),
      version: row.version,
    };
  }

  async save(market: MarketContext, next: FoodVerificationState): Promise<boolean> {
    if (next.marketId !== market.marketId) throw new Error('save: the row is of another Market');
    const data = {
      factsHash: next.factsHash,
      verifiedAt: toDate(next.verifiedAt),
      source: next.source,
      accountId: next.accountId,
      remindedAt: next.remindedAt === null ? null : toDate(next.remindedAt),
      version: next.version,
    };
    if (next.version === 1) {
      const inserted = await this.prisma.tx(market).catalogProductFoodVerification.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            productId: next.productId,
            ...data,
          },
        ],
        skipDuplicates: true,
      });
      return inserted.count === 1;
    }
    const { count } = await this.prisma.tx(market).catalogProductFoodVerification.updateMany({
      where: { marketId: market.marketId, productId: next.productId, version: next.version - 1 },
      data,
    });
    return count === 1;
  }

  async listDue(
    market: MarketContext,
    verifiedBefore: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).catalogProductFoodVerification.findMany({
      where: {
        marketId: market.marketId,
        remindedAt: null,
        verifiedAt: { lte: toDate(verifiedBefore) },
        product: { scope: 'SELLER', status: 'published' },
      },
      select: { productId: true },
      orderBy: [{ verifiedAt: 'asc' }, { productId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => row.productId as Id<'Product'>);
  }
}

/** Account ids per query of the frequent-reporter count. */
const ACCOUNT_CHUNK = 1_000;

/** The unique of a report (one per account and facts of a product). */
const REPORT_KEY = 'product_diet_reports_market_id_product_id_facts_hash_accoun_key';

/**
 * {@link DietReportRepository} over Prisma, in the caller's unit. Every `where` leads with the
 * caller's Market. The table's guard refuses every UPDATE but the erasure of the account id and
 * every DELETE of a report younger than the retention (migration 20261220150000).
 */
export class PrismaDietReportRepository implements DietReportRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, report: DietReport): Promise<boolean> {
    if (report.marketId !== market.marketId)
      throw new Error('insert: the report is of another Market');
    if (!validDietReport(report)) throw new Error('insert: the report is malformed');
    try {
      // ON CONFLICT DO NOTHING: a repeated report (or a lost race on the unique) answers false
      // without aborting the unit.
      const inserted = await this.prisma.tx(market).catalogProductDietReport.createMany({
        data: [
          {
            id: report.id,
            marketId: market.marketId,
            tenantId: market.tenantId,
            productId: report.productId,
            factsHash: report.factsHash,
            accountId: report.accountId,
            reason: report.reason,
            reviewId: report.reviewId,
            reopenedApproval: report.reopenedApproval,
            reportedAt: toDate(report.reportedAt),
          },
        ],
        skipDuplicates: true,
      });
      return inserted.count === 1;
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === REPORT_KEY) return false;
      throw error;
    }
  }

  async exists(
    market: MarketContext,
    productId: Id<'Product'>,
    factsHash: string,
    accountId: Id<'Account'>,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogProductDietReport.findFirst({
      where: { marketId: market.marketId, productId, factsHash, accountId },
      select: { id: true },
    });
    return row !== null;
  }

  async countSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).catalogProductDietReport.count({
      where: { marketId: market.marketId, accountId, reportedAt: { gte: toDate(since) } },
    });
  }

  async summaries(
    market: MarketContext,
    reviewIds: readonly Id<'DietReview'>[],
    frequent: { readonly reports: number; readonly since: Temporal.Instant },
  ): Promise<ReadonlyMap<Id<'DietReview'>, DietReportSummary>> {
    const result = new Map<Id<'DietReview'>, DietReportSummary>();
    if (reviewIds.length === 0) return result;
    const tx = this.prisma.tx(market);
    const ids = [...new Set(reviewIds)];
    const groups = await tx.catalogProductDietReport.groupBy({
      by: ['reviewId', 'reason', 'reopenedApproval'],
      where: { marketId: market.marketId, reviewId: { in: ids } },
      _count: { _all: true },
      orderBy: [{ reviewId: 'asc' }, { reason: 'asc' }, { reopenedApproval: 'asc' }],
    });
    for (const group of groups) {
      if (!isDietReportReason(group.reason)) continue;
      const id = group.reviewId as Id<'DietReview'>;
      const before = result.get(id) ?? NO_DIET_REPORTS;
      const count = group._count._all;
      result.set(id, {
        ...before,
        count: before.count + count,
        reasons: { ...before.reasons, [group.reason]: (before.reasons[group.reason] ?? 0) + count },
        reopenedApproval: before.reopenedApproval || group.reopenedApproval,
      });
    }
    if (result.size === 0) return result;
    // The abuse signal: which of the rows' reporters made many reports lately (ids stay here).
    const reporters = await tx.catalogProductDietReport.findMany({
      where: { marketId: market.marketId, reviewId: { in: ids }, accountId: { not: null } },
      select: { reviewId: true, accountId: true },
    });
    const accountIds = [...new Set(reporters.map((row) => row.accountId as string))];
    const frequentIds = new Set<string | null>();
    // In chunks, so a row many accounts reported never passes the bind-parameter limit.
    for (let start = 0; start < accountIds.length; start += ACCOUNT_CHUNK) {
      const busy = await tx.catalogProductDietReport.groupBy({
        by: ['accountId'],
        where: {
          marketId: market.marketId,
          accountId: { in: accountIds.slice(start, start + ACCOUNT_CHUNK) },
          reportedAt: { gte: toDate(frequent.since) },
        },
        _count: { _all: true },
        orderBy: { accountId: 'asc' },
      });
      for (const row of busy) {
        if (row._count._all >= frequent.reports) frequentIds.add(row.accountId);
      }
    }
    for (const row of reporters) {
      if (!frequentIds.has(row.accountId)) continue;
      const id = row.reviewId as Id<'DietReview'>;
      const before = result.get(id);
      if (before === undefined) continue;
      result.set(id, { ...before, frequentReporters: before.frequentReporters + 1 });
    }
    return result;
  }

  async forgetAccount(market: MarketContext, accountId: Id<'Account'>): Promise<number> {
    const changed = await this.prisma.tx(market).catalogProductDietReport.updateMany({
      where: { marketId: market.marketId, accountId },
      data: { accountId: null },
    });
    return changed.count;
  }

  async purgeBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogProductDietReport.findMany({
      where: { marketId: market.marketId, reportedAt: { lt: toDate(before) } },
      select: { id: true },
      orderBy: { reportedAt: 'asc' },
      take: limit,
    });
    if (rows.length === 0) return 0;
    const deleted = await tx.catalogProductDietReport.deleteMany({
      where: { marketId: market.marketId, id: { in: rows.map((row) => row.id) } },
    });
    return deleted.count;
  }
}
