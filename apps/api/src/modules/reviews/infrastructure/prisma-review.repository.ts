import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  NewModerationAction,
  NewReportRecord,
  ReplyRecord,
  HistoryRow,
  ModerationDetailRecord,
  NewSignal,
  ProductRatingTotal,
  ProductReviewRecord,
  PublishedReviewRef,
  QueueCursor,
  QueueRow,
  ReviewCursor,
  SellerReviewCursor,
  ReviewRepository,
  ReviewWindow,
  ReviewSort,
  SellerRatingRecord,
  StoredSellerSummary,
  StoredStarSummary,
} from '../application/ports/review.repository';
import { escapeLikeTerm } from '../../../platform/text/like-escape';
import { ILLNESS_DISPUTED } from '../domain/disputed-illness';
import {
  EMPTY_MODERATION_FILTER,
  MODERATION_LIST_VIEWS,
  type ModerationFilter,
  type ModerationSort,
} from '../domain/moderation-list';
import type { QueueTab } from '../domain/moderation';
import {
  EMPTY_SELLER_REVIEW_FILTER,
  SELLER_REVIEW_VIEWS,
  sellerReviewViewFilter,
  type SellerReviewFilter,
  type SellerReviewSort,
} from '../domain/seller-review-list';
import type { ReviewStatus, SellerRatingReason, SellerRatingStatus } from '../domain/rules';
import {
  summariseSellerGroups,
  summariseStarGroups,
  type SellerSummary,
  type StarSummary,
} from '../domain/summary';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The shop's own reply of a review, as the list reads it (the newest that is not superseded). */
const SELLER_REPLIES = (sellerId: Id<'Seller'>) => ({
  where: { sellerId, status: { not: 'superseded' } },
  orderBy: { createdAt: 'desc' as const },
});

/** The `where` of the shop's published reviews for a list filter (the twin of `sellerReviewMatches`). */
function sellerReviewWhere(
  market: MarketContext,
  sellerId: Id<'Seller'>,
  filter: SellerReviewFilter,
) {
  const and: Record<string, unknown>[] = [];
  if (filter.reply === 'published')
    and.push({ replies: { some: { sellerId, status: 'published' } } });
  if (filter.reply === 'none') and.push({ replies: { none: { sellerId, status: 'published' } } });
  if (filter.text !== null) {
    and.push({
      OR: [
        { title: { contains: escapeLikeTerm(filter.text), mode: 'insensitive' } },
        { body: { contains: escapeLikeTerm(filter.text), mode: 'insensitive' } },
      ],
    });
  }
  if (filter.anyId !== null) {
    and.push({
      OR: [
        { id: filter.anyId },
        { lastSellerOrderId: filter.anyId },
        { offerId: filter.anyId },
        { productId: filter.anyId },
      ],
    });
  }
  return {
    marketId: market.marketId,
    sellerId,
    status: 'published',
    ...(filter.minRating === null && filter.maxRating === null
      ? {}
      : {
          rating: {
            ...(filter.minRating === null ? {} : { gte: filter.minRating }),
            ...(filter.maxRating === null ? {} : { lte: filter.maxRating }),
          },
        }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          publishedAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    ...(and.length === 0 ? {} : { AND: and }),
  };
}
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const fromNullable = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : fromDate(date);

interface ReviewRow {
  readonly id: string;
  readonly accountId: string | null;
  readonly productId: string;
  readonly offerId: string;
  readonly sellerId: string;
  readonly lastSellerOrderId: string | null;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly locale: string;
  readonly anonymous: boolean;
  readonly status: string;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
  readonly publishedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly lastPurchaseAt: Date;
  readonly tags: string[];
  readonly checkDueAt: Date | null;
}

const toReview = (row: ReviewRow): ProductReviewRecord => ({
  id: row.id as Id<'ProductReview'>,
  accountId: row.accountId as Id<'Account'> | null,
  productId: row.productId as Id<'Product'>,
  offerId: row.offerId as Id<'Offer'>,
  sellerId: row.sellerId as Id<'Seller'>,
  lastSellerOrderId: row.lastSellerOrderId as Id<'SellerOrder'> | null,
  rating: row.rating,
  title: row.title,
  body: row.body,
  locale: row.locale,
  anonymous: row.anonymous,
  status: row.status as ReviewStatus,
  createdAt: fromDate(row.createdAt),
  editedAt: fromNullable(row.editedAt),
  publishedAt: fromNullable(row.publishedAt),
  deletedAt: fromNullable(row.deletedAt),
  lastPurchaseAt: fromDate(row.lastPurchaseAt),
  tags: row.tags,
  checkDueAt: fromNullable(row.checkDueAt),
});

const reviewColumns = (record: ProductReviewRecord) => ({
  accountId: record.accountId,
  offerId: record.offerId,
  sellerId: record.sellerId,
  lastSellerOrderId: record.lastSellerOrderId,
  rating: record.rating,
  title: record.title,
  body: record.body,
  locale: record.locale,
  anonymous: record.anonymous,
  status: record.status,
  createdAt: toDate(record.createdAt),
  editedAt: record.editedAt === null ? null : toDate(record.editedAt),
  publishedAt: record.publishedAt === null ? null : toDate(record.publishedAt),
  deletedAt: record.deletedAt === null ? null : toDate(record.deletedAt),
  lastPurchaseAt: toDate(record.lastPurchaseAt),
  tags: [...record.tags],
  // Only a held review waits for a check (CHECK `product_reviews_check_due_at_check`).
  checkDueAt: record.status === 'held' && record.checkDueAt ? toDate(record.checkDueAt) : null,
});

const toRating = (row: {
  readonly id: string;
  readonly accountId: string | null;
  readonly sellerOrderId: string | null;
  readonly sellerId: string;
  readonly satisfaction: number;
  readonly asDescribed: boolean | null;
  readonly arrivedOk: boolean | null;
  readonly reasonCode: string | null;
  readonly status: string;
  readonly createdAt: Date;
}): SellerRatingRecord => ({
  id: row.id as Id<'SellerRating'>,
  accountId: row.accountId as Id<'Account'> | null,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'> | null,
  sellerId: row.sellerId as Id<'Seller'>,
  satisfaction: row.satisfaction,
  asDescribed: row.asDescribed,
  arrivedOk: row.arrivedOk,
  reasonCode: row.reasonCode as SellerRatingReason | null,
  status: row.status as SellerRatingStatus,
  createdAt: fromDate(row.createdAt),
});

const toReply = (
  row: {
    readonly id: string;
    readonly reviewId: string;
    readonly sellerId: string;
    readonly body: string;
    readonly status: string;
    readonly createdAt: Date;
    readonly editedAt: Date | null;
  } | null,
): ReplyRecord | null =>
  row === null
    ? null
    : {
        id: row.id as Id<'ReviewReply'>,
        reviewId: row.reviewId as Id<'ProductReview'>,
        sellerId: row.sellerId as Id<'Seller'>,
        body: row.body,
        status: row.status as ReplyRecord['status'],
        createdAt: fromDate(row.createdAt),
        editedAt: row.editedAt === null ? null : fromDate(row.editedAt),
      };

/** The columns of one stored summary row. */
type SummaryRow = Awaited<ReturnType<PrismaService['tx']>>['reviewsRatingSummary'] extends {
  findMany(...args: never[]): Promise<(infer R)[]>;
}
  ? R
  : never;

const summaryColumns = (
  summary: StarSummary,
  seller: SellerSummary | null,
  now: Temporal.Instant,
) => ({
  count: summary.count,
  sum: summary.sum,
  histogram1: summary.histogram[0],
  histogram2: summary.histogram[1],
  histogram3: summary.histogram[2],
  histogram4: summary.histogram[3],
  histogram5: summary.histogram[4],
  ratedSellerOrders: seller?.ratedSellerOrders ?? 0,
  satisfiedCount: seller?.satisfiedCount ?? 0,
  asDescribedYes: seller?.asDescribedYes ?? 0,
  arrivedOkYes: seller?.arrivedOkYes ?? 0,
  asDescribedAnswered: seller?.asDescribedAnswered ?? 0,
  arrivedOkAnswered: seller?.arrivedOkAnswered ?? 0,
  rebuiltAt: toDate(now),
});

const starsOf = (row: {
  readonly count: number;
  readonly sum: number;
  readonly histogram1: number;
  readonly histogram2: number;
  readonly histogram3: number;
  readonly histogram4: number;
  readonly histogram5: number;
}): StarSummary => ({
  count: row.count,
  sum: row.sum,
  histogram: [row.histogram1, row.histogram2, row.histogram3, row.histogram4, row.histogram5],
});

/** The rows a queue tab lists (the status and report conditions of each tab). */
const tabWhere = (tab: QueueTab) => {
  switch (tab) {
    case 'held':
      return { status: 'held' };
    case 'reported':
      return {
        status: { in: ['published', 'held', 'hidden'] },
        reports: { some: { status: 'open' } },
      };
    case 'actioned':
      return { status: { in: ['hidden', 'removed'] } };
  }
};

/** The `where` of the moderation list for a filter (the twin of `moderationMatches`). */
function moderationWhere(market: MarketContext, filter: ModerationFilter) {
  const and: Record<string, unknown>[] = [];
  if (filter.view === 'all') {
    and.push({ OR: (['held', 'reported', 'actioned'] as const).map((tab) => tabWhere(tab)) });
  } else {
    and.push(tabWhere(filter.view));
  }
  if (filter.reportReason !== null) {
    and.push({ reports: { some: { status: 'open', reasonCode: filter.reportReason } } });
  }
  if (filter.text !== null) {
    and.push({
      OR: [
        { title: { contains: escapeLikeTerm(filter.text), mode: 'insensitive' } },
        { body: { contains: escapeLikeTerm(filter.text), mode: 'insensitive' } },
      ],
    });
  }
  if (filter.anyId !== null) {
    and.push({
      OR: [{ id: filter.anyId }, { offerId: filter.anyId }, { productId: filter.anyId }],
    });
  }
  return {
    marketId: market.marketId,
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    ...(filter.minRating === null && filter.maxRating === null
      ? {}
      : {
          rating: {
            ...(filter.minRating === null ? {} : { gte: filter.minRating }),
            ...(filter.maxRating === null ? {} : { lte: filter.maxRating }),
          },
        }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          createdAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    AND: and,
  };
}

/** {@link ReviewRepository} on the `reviews` schema, scoped by `marketId`. */
export class PrismaReviewRepository implements ReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ---- product reviews ----------------------------------------------------------------------

  async findOwnProductReview(
    market: MarketContext,
    accountId: Id<'Account'>,
    productId: Id<'Product'>,
  ) {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, accountId, productId },
    });
    return row === null ? null : toReview(row);
  }

  async findOwnProductReviewById(
    market: MarketContext,
    accountId: Id<'Account'>,
    reviewId: Id<'ProductReview'>,
  ) {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, accountId, id: reviewId },
    });
    return row === null ? null : toReview(row);
  }

  async insertProductReviewIfAbsent(market: MarketContext, record: ProductReviewRecord) {
    const created = await this.prisma.tx(market).reviewsProductReview.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          productId: record.productId,
          ...reviewColumns(record),
        },
      ],
      skipDuplicates: true,
    });
    return created.count > 0;
  }

  async saveProductReview(
    market: MarketContext,
    record: ProductReviewRecord,
    expectedStatus: ReviewStatus,
  ) {
    const updated = await this.prisma.tx(market).reviewsProductReview.updateMany({
      where: { marketId: market.marketId, id: record.id, status: expectedStatus },
      data: reviewColumns(record),
    });
    return updated.count === 0 ? ('stale' as const) : ('saved' as const);
  }

  async lockAccount(market: MarketContext, accountId: Id<'Account'>) {
    await this.prisma.namedQuery(market, 'reviews.lock-account', { accountId });
  }

  async countSubmissionsSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const [actions, ratings] = await Promise.all([
      tx.reviewsModerationAction.count({
        where: {
          marketId: market.marketId,
          createdAt: { gte: toDate(since) },
          action: { in: ['publish', 'auto-hold', 'author-edit', 'author-delete'] },
          // A moderator's own rows (publish of a held review) are not the author's writes.
          actorAccountId: null,
          review: { accountId },
        },
      }),
      tx.reviewsSellerRating.count({
        where: { marketId: market.marketId, accountId, createdAt: { gte: toDate(since) } },
      }),
    ]);
    return actions + ratings;
  }

  async listModerationQueue(
    market: MarketContext,
    query: { readonly tab: QueueTab; readonly after: QueueCursor | null; readonly limit: number },
  ): Promise<readonly QueueRow[]> {
    const tx = this.prisma.tx(market);
    const after = query.after;
    const rows = await tx.reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        ...tabWhere(query.tab),
        ...(after === null
          ? {}
          : {
              OR: [
                { createdAt: { lt: toDate(after.createdAt) } },
                { createdAt: toDate(after.createdAt), id: { lt: after.id } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [reports, signals] = await Promise.all([
      tx.reviewsReport.groupBy({
        by: ['reviewId'],
        where: { marketId: market.marketId, reviewId: { in: ids }, status: 'open' },
        _count: { _all: true },
      }),
      tx.reviewsSignal.findMany({
        where: { marketId: market.marketId, subjectKind: 'product-review', subjectId: { in: ids } },
        select: { subjectId: true, code: true },
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const open = new Map(reports.map((r) => [r.reviewId, r._count._all]));
    return rows.map((row) => ({
      review: toReview(row),
      openReports: open.get(row.id) ?? 0,
      signalCodes: [...new Set(signals.filter((s) => s.subjectId === row.id).map((s) => s.code))],
    }));
  }

  /** Adds the open-report count and the signal codes to review rows. */
  private async queueRows(market: MarketContext, rows: readonly ReviewRow[]): Promise<QueueRow[]> {
    if (rows.length === 0) return [];
    const tx = this.prisma.tx(market);
    const ids = rows.map((row) => row.id);
    const [reports, signals] = await Promise.all([
      tx.reviewsReport.groupBy({
        by: ['reviewId'],
        where: { marketId: market.marketId, reviewId: { in: ids }, status: 'open' },
        _count: { _all: true },
      }),
      tx.reviewsSignal.findMany({
        where: { marketId: market.marketId, subjectKind: 'product-review', subjectId: { in: ids } },
        select: { subjectId: true, code: true },
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const open = new Map(reports.map((r) => [r.reviewId, r._count._all]));
    return rows.map((row) => ({
      review: toReview(row),
      openReports: open.get(row.id) ?? 0,
      signalCodes: [...new Set(signals.filter((s) => s.subjectId === row.id).map((s) => s.code))],
    }));
  }

  async queryModerationList(
    market: MarketContext,
    filter: ModerationFilter,
    sort: ModerationSort,
    offset: number,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: moderationWhere(market, filter),
      orderBy:
        sort.key === 'submitted'
          ? [{ createdAt: sort.direction }, { id: sort.direction }]
          : [{ rating: sort.direction }, { id: sort.direction }],
      skip: offset,
      take: limit,
    });
    return this.queueRows(market, rows);
  }

  countModerationListWhere(market: MarketContext, filter: ModerationFilter) {
    return this.prisma
      .tx(market)
      .reviewsProductReview.count({ where: moderationWhere(market, filter) });
  }

  async moderationViewCounts(market: MarketContext) {
    const tx = this.prisma.tx(market);
    const counts = await Promise.all(
      MODERATION_LIST_VIEWS.map((view) =>
        tx.reviewsProductReview.count({
          where: moderationWhere(market, { ...EMPTY_MODERATION_FILTER, view }),
        }),
      ),
    );
    return { all: counts[0]!, held: counts[1]!, reported: counts[2]!, actioned: counts[3]! };
  }

  async findModerationRowsByIds(market: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    if (reviewIds.length === 0) return [];
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        ...moderationWhere(market, EMPTY_MODERATION_FILTER),
        id: { in: [...reviewIds] },
      },
    });
    return this.queueRows(market, rows);
  }

  async countModerationQueue(market: MarketContext) {
    const tx = this.prisma.tx(market);
    const count = (tab: QueueTab) =>
      tx.reviewsProductReview.count({ where: { marketId: market.marketId, ...tabWhere(tab) } });
    const [held, reported, actioned] = await Promise.all([
      count('held'),
      count('reported'),
      count('actioned'),
    ]);
    return { held, reported, actioned };
  }

  async findForModeration(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
  ): Promise<ModerationDetailRecord | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.reviewsProductReview.findFirst({
      where: { marketId: market.marketId, id: reviewId },
    });
    if (row === null) return null;
    const [reports, signals, actions] = await Promise.all([
      tx.reviewsReport.groupBy({
        by: ['reasonCode'],
        where: { marketId: market.marketId, reviewId, status: 'open' },
        _count: { _all: true },
      }),
      tx.reviewsSignal.findMany({
        where: { marketId: market.marketId, subjectKind: 'product-review', subjectId: reviewId },
        select: { code: true },
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
      }),
      tx.reviewsModerationAction.findMany({
        where: { marketId: market.marketId, reviewId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return {
      review: toReview(row),
      openReports: reports
        .map((r) => ({ reasonCode: r.reasonCode, count: r._count._all }))
        .sort((a, b) => b.count - a.count || a.reasonCode.localeCompare(b.reasonCode)),
      signalCodes: [...new Set(signals.map((s) => s.code))],
      history: actions.map((a) => ({
        action: a.action as HistoryRow['action'],
        reasonCode: a.reasonCode,
        fromStatus: a.fromStatus as ReviewStatus | null,
        toStatus: a.toStatus as ReviewStatus,
        byModerator: a.actorAccountId !== null,
        at: fromDate(a.createdAt),
      })),
    };
  }

  async closeOpenReports(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    status: 'actioned' | 'dismissed',
    reasonCode?: string,
  ) {
    const result = await this.prisma.tx(market).reviewsReport.updateMany({
      where: {
        marketId: market.marketId,
        reviewId,
        status: { in: ['open', 'waiting'] },
        ...(reasonCode === undefined ? {} : { reasonCode }),
      },
      data: { status },
    });
    return result.count;
  }

  async lockSellerDisputes(market: MarketContext, sellerId: Id<'Seller'>) {
    // The module's own advisory lock, keyed by the shop's id: no account has the same UUID.
    await this.prisma.namedQuery(market, 'reviews.lock-account', { accountId: sellerId });
  }

  async countDisputedSince(market: MarketContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    // No index of its own: asked last, only for a dispute that passed every other guard.
    return this.prisma.tx(market).reviewsProductReview.count({
      where: {
        marketId: market.marketId,
        sellerId,
        moderationActions: {
          some: {
            marketId: market.marketId,
            action: 'hold',
            reasonCode: ILLNESS_DISPUTED,
            createdAt: { gte: toDate(since) },
          },
        },
      },
    });
  }

  async wasDeletedAfterModeration(market: MarketContext, reviewId: Id<'ProductReview'>) {
    const found = await this.prisma.tx(market).reviewsModerationAction.findFirst({
      where: {
        marketId: market.marketId,
        reviewId,
        action: 'author-delete',
        fromStatus: { in: ['hidden', 'removed'] },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async countFirstTimeReviewersOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    exceptAccountId: Id<'Account'>,
    cap: number,
  ) {
    const tx = this.prisma.tx(market);
    const sinceDate = toDate(since);
    const [reviews, ratings] = await Promise.all([
      tx.reviewsProductReview.findMany({
        where: {
          marketId: market.marketId,
          sellerId,
          createdAt: { gte: sinceDate },
          accountId: { not: null, notIn: [exceptAccountId] },
        },
        select: { accountId: true },
        distinct: ['accountId'],
        take: cap * 4,
      }),
      tx.reviewsSellerRating.findMany({
        where: {
          marketId: market.marketId,
          sellerId,
          createdAt: { gte: sinceDate },
          accountId: { not: null, notIn: [exceptAccountId] },
        },
        select: { accountId: true },
        distinct: ['accountId'],
        take: cap * 4,
      }),
    ]);
    const accounts = [
      ...new Set(
        [...reviews, ...ratings].flatMap((row) => (row.accountId === null ? [] : [row.accountId])),
      ),
    ];
    if (accounts.length === 0) return 0;
    // Two queries for all candidates together (never one per account).
    const [earlierReviews, earlierRatings] = await Promise.all([
      tx.reviewsProductReview.findMany({
        where: {
          marketId: market.marketId,
          accountId: { in: accounts },
          createdAt: { lt: sinceDate },
        },
        select: { accountId: true },
        distinct: ['accountId'],
      }),
      tx.reviewsSellerRating.findMany({
        where: {
          marketId: market.marketId,
          accountId: { in: accounts },
          createdAt: { lt: sinceDate },
        },
        select: { accountId: true },
        distinct: ['accountId'],
      }),
    ]);
    const known = new Set([...earlierReviews, ...earlierRatings].map((row) => row.accountId));
    return Math.min(accounts.filter((accountId) => !known.has(accountId)).length, cap);
  }

  async latestHideReasons(market: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    const reasons = new Map<Id<'ProductReview'>, string>();
    if (reviewIds.length === 0) return reasons;
    const rows = await this.prisma.tx(market).reviewsModerationAction.findMany({
      where: {
        marketId: market.marketId,
        reviewId: { in: [...reviewIds] },
        action: { in: ['hide', 'remove'] },
        actorAccountId: { not: null },
      },
      select: { reviewId: true, reasonCode: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    // Oldest first, so the latest action of a review is the one that stays in the map.
    for (const row of rows) reasons.set(row.reviewId as Id<'ProductReview'>, row.reasonCode);
    return reasons;
  }

  async listOwnProductReviews(market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        status: { not: 'deleted-by-author' },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toReview);
  }

  async reviewedProductIds(
    market: MarketContext,
    accountId: Id<'Account'>,
    productIds: readonly Id<'Product'>[],
  ) {
    if (productIds.length === 0) return new Set<Id<'Product'>>();
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        productId: { in: [...productIds] },
        status: { not: 'deleted-by-author' },
      },
      select: { productId: true },
    });
    return new Set(rows.map((row) => row.productId as Id<'Product'>));
  }

  async listPublishedProductReviews(
    market: MarketContext,
    productId: Id<'Product'>,
    query: {
      readonly sort: ReviewSort;
      readonly stars: number | null;
      readonly tag?: string | null;
      readonly withPhotos?: boolean;
      readonly after: ReviewCursor | null;
      readonly limit: number;
    },
  ) {
    const after = query.after;
    const publishedAfter =
      after === null
        ? []
        : [
            { publishedAt: { lt: toDate(after.publishedAt) } },
            { publishedAt: toDate(after.publishedAt), id: { lt: after.id } },
          ];
    // `recent`: (published time, id) descending. `helpful`: (votes, published time, id)
    // descending, so the position after the last row shown is "fewer votes, or as many votes and
    // older, or as many votes at the same time and a smaller id".
    const position =
      after === null
        ? {}
        : query.sort === 'recent'
          ? { OR: publishedAfter }
          : {
              OR: [
                { helpfulCount: { lt: after.helpfulCount } },
                { helpfulCount: after.helpfulCount, OR: publishedAfter },
              ],
            };
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        productId,
        status: 'published',
        ...(query.stars === null ? {} : { rating: query.stars }),
        // The product's published rows come from the public list index; the tag is a filter.
        ...(query.tag === undefined || query.tag === null ? {} : { tags: { has: query.tag } }),
        // Reviews v2 phase 6: an EXISTS on the review's photos (their review index).
        ...(query.withPhotos === true ? { photos: { some: { status: 'active' } } } : {}),
        ...position,
      },
      orderBy:
        query.sort === 'recent'
          ? [{ publishedAt: 'desc' }, { id: 'desc' }]
          : [{ helpfulCount: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
      include: {
        replies: { where: { status: 'published' }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      take: query.limit,
    });
    return rows.map((row) => {
      const reply = toReply(row.replies[0] ?? null);
      return {
        ...toReview(row),
        publicId: row.publicId,
        helpfulCount: row.helpfulCount,
        reply:
          reply === null
            ? null
            : {
                sellerId: reply.sellerId,
                body: reply.body,
                createdAt: reply.createdAt,
                editedAt: reply.editedAt,
              },
      };
    });
  }

  async findPublicCursor(market: MarketContext, productId: Id<'Product'>, publicId: string) {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, productId, publicId },
      select: { id: true, publishedAt: true, helpfulCount: true },
    });
    if (row === null || row.publishedAt === null) return null;
    return {
      publishedAt: fromDate(row.publishedAt),
      id: row.id as Id<'ProductReview'>,
      helpfulCount: row.helpfulCount,
    };
  }

  // ---- helpful votes ------------------------------------------------------------------------

  async findPublishedByPublicId(
    market: MarketContext,
    publicId: string,
  ): Promise<PublishedReviewRef | null> {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, publicId, status: 'published' },
      select: { id: true, productId: true, sellerId: true, accountId: true, helpfulCount: true },
    });
    if (row === null) return null;
    return {
      id: row.id as Id<'ProductReview'>,
      productId: row.productId as Id<'Product'>,
      sellerId: row.sellerId as Id<'Seller'>,
      accountId: row.accountId as Id<'Account'> | null,
      helpfulCount: row.helpfulCount,
    };
  }

  async insertHelpfulVote(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ) {
    // The primary key makes a second vote of one account a no-op; the trigger counts only a
    // vote that was inserted.
    const created = await this.prisma.tx(market).reviewsHelpfulVote.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          reviewId,
          accountId,
          createdAt: toDate(at),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async deleteHelpfulVote(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    accountId: Id<'Account'>,
  ) {
    const removed = await this.prisma.tx(market).reviewsHelpfulVote.deleteMany({
      where: { marketId: market.marketId, reviewId, accountId },
    });
    return removed.count === 1;
  }

  async readHelpfulCount(market: MarketContext, reviewId: Id<'ProductReview'>) {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, id: reviewId },
      select: { helpfulCount: true },
    });
    return row?.helpfulCount ?? 0;
  }

  async countHelpfulVotesSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ) {
    return this.prisma.tx(market).reviewsHelpfulVote.count({
      where: { marketId: market.marketId, accountId, createdAt: { gte: toDate(since) } },
    });
  }

  // ---- ratings for search -------------------------------------------------------------------

  async listProductRatingTotals(
    market: MarketContext,
    after: Id<'Product'> | null,
    limit: number,
  ): Promise<readonly ProductRatingTotal[]> {
    const rows = await this.prisma.tx(market).reviewsRatingSummary.findMany({
      where: {
        marketId: market.marketId,
        subjectKind: 'product',
        count: { gt: 0 },
        ...(after === null ? {} : { subjectId: { gt: after } }),
      },
      orderBy: { subjectId: 'asc' },
      take: limit,
      select: { subjectId: true, count: true, sum: true },
    });
    return rows.map((row) => ({
      productId: row.subjectId as Id<'Product'>,
      count: row.count,
      sum: row.sum,
    }));
  }

  // ---- the seller's side (package 4) ---------------------------------------------------------

  async listSellerReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    query: { readonly after: SellerReviewCursor | null; readonly limit: number },
  ) {
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        status: 'published',
        ...(query.after === null
          ? {}
          : {
              OR: [
                { publishedAt: { lt: toDate(query.after.publishedAt) } },
                { publishedAt: toDate(query.after.publishedAt), id: { lt: query.after.id } },
              ],
            }),
      },
      include: {
        replies: {
          where: { sellerId, status: { not: 'superseded' } },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.map((row) => ({ review: toReview(row), reply: toReply(row.replies[0] ?? null) }));
  }

  async listSellerStatsReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        status: 'published',
        publishedAt: { gte: toDate(since) },
      },
      select: {
        rating: true,
        publishedAt: true,
        replies: { where: { sellerId, status: 'published' }, select: { createdAt: true }, take: 1 },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.flatMap((row) =>
      row.publishedAt === null
        ? []
        : [
            {
              rating: row.rating,
              publishedAt: Temporal.Instant.fromEpochMilliseconds(row.publishedAt.getTime()),
              repliedAt:
                row.replies[0] === undefined
                  ? null
                  : Temporal.Instant.fromEpochMilliseconds(row.replies[0].createdAt.getTime()),
            },
          ],
    );
  }

  async groupSellerArrivalSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ) {
    const rows = await this.prisma.tx(market).reviewsSellerRating.groupBy({
      by: ['arrivedOk', 'reasonCode'],
      where: {
        marketId: market.marketId,
        sellerId,
        status: 'published',
        createdAt: { gte: toDate(since) },
      },
      _count: { _all: true },
    });
    return rows.map((row) => ({
      arrivedOk: row.arrivedOk,
      reasonCode: row.reasonCode as SellerRatingReason | null,
      count: row._count._all,
    }));
  }

  async querySellerReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerReviewFilter,
    sort: SellerReviewSort,
    offset: number,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: sellerReviewWhere(market, sellerId, filter),
      include: { replies: SELLER_REPLIES(sellerId) },
      orderBy:
        sort.key === 'published'
          ? [{ publishedAt: sort.direction }, { id: sort.direction }]
          : [{ rating: sort.direction }, { id: sort.direction }],
      skip: offset,
      take: limit,
    });
    return rows.map((row) => ({ review: toReview(row), reply: toReply(row.replies[0] ?? null) }));
  }

  countSellerReviewsWhere(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerReviewFilter,
  ) {
    return this.prisma
      .tx(market)
      .reviewsProductReview.count({ where: sellerReviewWhere(market, sellerId, filter) });
  }

  async sellerReviewViewCounts(market: MarketContext, sellerId: Id<'Seller'>) {
    const tx = this.prisma.tx(market);
    const count = (filter: SellerReviewFilter) =>
      tx.reviewsProductReview.count({ where: sellerReviewWhere(market, sellerId, filter) });
    const [all, unanswered, answered, low] = await Promise.all(
      SELLER_REVIEW_VIEWS.map((view) =>
        count({ ...EMPTY_SELLER_REVIEW_FILTER, ...sellerReviewViewFilter(view) }),
      ),
    );
    return { all: all!, unanswered: unanswered!, answered: answered!, low: low! };
  }

  async findSellerReviewsByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewIds: readonly Id<'ProductReview'>[],
  ) {
    if (reviewIds.length === 0) return [];
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        ...sellerReviewWhere(market, sellerId, EMPTY_SELLER_REVIEW_FILTER),
        id: { in: [...reviewIds] },
      },
      include: { replies: SELLER_REPLIES(sellerId) },
    });
    return rows.map((row) => ({ review: toReview(row), reply: toReply(row.replies[0] ?? null) }));
  }

  async findSellerReview(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewId: Id<'ProductReview'>,
  ) {
    const row = await this.prisma.tx(market).reviewsProductReview.findFirst({
      where: { marketId: market.marketId, sellerId, id: reviewId },
      include: {
        replies: {
          where: { sellerId, status: { not: 'superseded' } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    return row === null ? null : { review: toReview(row), reply: toReply(row.replies[0] ?? null) };
  }

  async supersedeReplies(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    exceptSellerId: Id<'Seller'> | null,
  ) {
    const changed = await this.prisma.tx(market).reviewsReply.updateMany({
      where: {
        marketId: market.marketId,
        reviewId,
        status: 'published',
        ...(exceptSellerId === null ? {} : { sellerId: { not: exceptSellerId } }),
      },
      data: { status: 'superseded' },
    });
    return changed.count;
  }

  async lockPublishedReviewOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewId: Id<'ProductReview'>,
  ) {
    // The row is rewritten with its own value: the write takes the row lock a concurrent move
    // (which also updates the row) must wait for, and the count says whether it is still ours.
    const locked = await this.prisma.tx(market).reviewsProductReview.updateMany({
      where: { marketId: market.marketId, id: reviewId, sellerId, status: 'published' },
      data: { status: 'published' },
    });
    return locked.count > 0;
  }

  async insertReplyIfAbsent(market: MarketContext, reply: ReplyRecord) {
    const created = await this.prisma.tx(market).reviewsReply.createMany({
      data: [
        {
          id: reply.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          reviewId: reply.reviewId,
          sellerId: reply.sellerId,
          body: reply.body,
          status: reply.status,
          createdAt: toDate(reply.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count > 0;
  }

  async saveReply(market: MarketContext, reply: ReplyRecord) {
    // Only the shop's own published reply changes, and only its text and edit time: a
    // moderator's status is never written from here.
    await this.prisma.tx(market).reviewsReply.updateMany({
      where: {
        marketId: market.marketId,
        id: reply.id,
        sellerId: reply.sellerId,
        status: 'published',
      },
      data: {
        body: reply.body,
        editedAt: reply.editedAt === null ? null : toDate(reply.editedAt),
      },
    });
  }

  async insertReportIfAbsent(market: MarketContext, report: NewReportRecord) {
    const created = await this.prisma.tx(market).reviewsReport.createMany({
      data: [
        {
          id: report.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          reviewId: report.reviewId,
          reporterAccountId: report.reporterAccountId,
          reasonCode: report.reasonCode,
          status: report.status ?? 'open',
          createdAt: toDate(report.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count > 0;
  }

  async reopenReport(
    market: MarketContext,
    report: Pick<NewReportRecord, 'reviewId' | 'reporterAccountId' | 'reasonCode'>,
  ) {
    await this.prisma.tx(market).reviewsReport.updateMany({
      where: {
        marketId: market.marketId,
        reviewId: report.reviewId,
        reporterAccountId: report.reporterAccountId,
      },
      data: { reasonCode: report.reasonCode, status: 'open' },
    });
  }

  // ---- buyer reports (reviews v2 phase 3) ----------------------------------------------------

  async lockPublishedReview(market: MarketContext, reviewId: Id<'ProductReview'>) {
    // The row is rewritten with its own value, so a second report of the review waits here.
    const locked = await this.prisma.tx(market).reviewsProductReview.updateMany({
      where: { marketId: market.marketId, id: reviewId, status: 'published' },
      data: { status: 'published' },
    });
    return locked.count > 0;
  }

  async reportStateOf(market: MarketContext, reviewId: Id<'ProductReview'>) {
    // Served by the unique key (market, review, reporter).
    const groups = await this.prisma.tx(market).reviewsReport.groupBy({
      by: ['status'],
      where: { marketId: market.marketId, reviewId, status: { in: ['open', 'waiting'] } },
      _count: { _all: true },
    });
    const of = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0;
    return { open: of('open'), waiting: of('waiting') };
  }

  async openWaitingReports(market: MarketContext, reviewId: Id<'ProductReview'>) {
    const result = await this.prisma.tx(market).reviewsReport.updateMany({
      where: { marketId: market.marketId, reviewId, status: 'waiting' },
      data: { status: 'open' },
    });
    return result.count;
  }

  countReportsSince(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    // Served by (market, reporter, created desc).
    return this.prisma.tx(market).reviewsReport.count({
      where: {
        marketId: market.marketId,
        reporterAccountId: accountId,
        createdAt: { gte: toDate(since) },
      },
    });
  }

  // ---- seller ratings -----------------------------------------------------------------------

  async insertSellerRatingIfAbsent(market: MarketContext, record: SellerRatingRecord) {
    const created = await this.prisma.tx(market).reviewsSellerRating.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: record.accountId,
          sellerOrderId: record.sellerOrderId,
          sellerId: record.sellerId,
          satisfaction: record.satisfaction,
          asDescribed: record.asDescribed,
          arrivedOk: record.arrivedOk,
          reasonCode: record.reasonCode,
          status: record.status,
          createdAt: toDate(record.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count > 0;
  }

  async listOwnSellerRatings(market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const rows = await this.prisma.tx(market).reviewsSellerRating.findMany({
      where: { marketId: market.marketId, accountId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRating);
  }

  async reviewedSellerOrder(
    market: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderId: Id<'SellerOrder'>,
  ) {
    const tx = this.prisma.tx(market);
    const review = await tx.reviewsProductReview.findFirst({
      where: {
        marketId: market.marketId,
        accountId,
        lastSellerOrderId: sellerOrderId,
        status: { not: 'deleted-by-author' },
      },
      select: { id: true },
    });
    if (review !== null) return true;
    const rating = await tx.reviewsSellerRating.findFirst({
      where: { marketId: market.marketId, accountId, sellerOrderId },
      select: { id: true },
    });
    return rating !== null;
  }

  async recentlyHelpfulReviews(
    market: MarketContext,
    query: {
      readonly since: Temporal.Instant;
      readonly after: Id<'ProductReview'> | null;
      readonly limit: number;
    },
  ) {
    // The votes are read by (market, created_at) through `helpful_votes_market_id_created_at_idx`
    // (phase 5b); the reviews by their key.
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        status: 'published',
        accountId: { not: null },
        helpfulCount: { gt: 0 },
        ...(query.after === null ? {} : { id: { gt: query.after } }),
        helpfulVotes: { some: { createdAt: { gte: new Date(query.since.epochMilliseconds) } } },
      },
      orderBy: { id: 'asc' },
      take: query.limit,
      select: { id: true, productId: true, accountId: true, helpfulCount: true },
    });
    return rows.flatMap((row) =>
      row.accountId === null
        ? []
        : [
            {
              reviewId: row.id as Id<'ProductReview'>,
              productId: row.productId as Id<'Product'>,
              accountId: row.accountId as Id<'Account'>,
              helpfulCount: row.helpfulCount,
            },
          ],
    );
  }

  async ratedSellerOrderIds(
    market: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ) {
    if (sellerOrderIds.length === 0) return new Set<Id<'SellerOrder'>>();
    const rows = await this.prisma.tx(market).reviewsSellerRating.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        sellerOrderId: { in: [...sellerOrderIds] },
      },
      select: { sellerOrderId: true },
    });
    return new Set(rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>));
  }

  // ---- the log and the signals --------------------------------------------------------------

  async appendModerationAction(market: MarketContext, action: NewModerationAction) {
    await this.prisma.tx(market).reviewsModerationAction.create({
      data: {
        id: action.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        reviewId: action.reviewId,
        actorAccountId: action.actorAccountId,
        action: action.action,
        reasonCode: action.reasonCode,
        fromStatus: action.fromStatus,
        toStatus: action.toStatus,
        createdAt: toDate(action.at),
      },
    });
  }

  async appendSignals(market: MarketContext, signals: readonly NewSignal[]) {
    if (signals.length === 0) return;
    await this.prisma.tx(market).reviewsSignal.createMany({
      data: signals.map((signal) => ({
        id: signal.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        subjectKind: signal.subject,
        subjectId: signal.subjectId,
        code: signal.code,
        at: toDate(signal.at),
      })),
    });
  }

  // ---- summaries ----------------------------------------------------------------------------

  async readProductSummary(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<StoredStarSummary | null> {
    const row = await this.prisma.tx(market).reviewsRatingSummary.findFirst({
      where: { marketId: market.marketId, subjectKind: 'product', subjectId: productId },
    });
    return row === null ? null : { ...starsOf(row), rebuiltAt: fromDate(row.rebuiltAt) };
  }

  async readTagCounts(market: MarketContext, productId: Id<'Product'>) {
    // The primary key (market, product, tag) serves it.
    const rows = await this.prisma.tx(market).reviewsTagCount.findMany({
      where: { marketId: market.marketId, productId },
      select: { tagCode: true, count: true },
    });
    return rows.map((row) => ({ tag: row.tagCode, count: row.count }));
  }

  async readProductSummaries(market: MarketContext, productIds: readonly Id<'Product'>[]) {
    const found = new Map<Id<'Product'>, StoredStarSummary>();
    if (productIds.length === 0) return found;
    const rows = await this.prisma.tx(market).reviewsRatingSummary.findMany({
      where: {
        marketId: market.marketId,
        subjectKind: 'product',
        subjectId: { in: [...productIds] },
      },
    });
    for (const row of rows) {
      found.set(row.subjectId as Id<'Product'>, {
        ...starsOf(row),
        rebuiltAt: fromDate(row.rebuiltAt),
      });
    }
    return found;
  }

  async readSellerSummary(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<StoredSellerSummary | null> {
    const row = await this.prisma.tx(market).reviewsRatingSummary.findFirst({
      where: { marketId: market.marketId, subjectKind: 'seller', subjectId: sellerId },
    });
    return row === null
      ? null
      : {
          ...starsOf(row),
          ratedSellerOrders: row.ratedSellerOrders,
          satisfiedCount: row.satisfiedCount,
          asDescribedYes: row.asDescribedYes,
          arrivedOkYes: row.arrivedOkYes,
          asDescribedAnswered: row.asDescribedAnswered,
          arrivedOkAnswered: row.arrivedOkAnswered,
          rebuiltAt: fromDate(row.rebuiltAt),
        };
  }

  async rebuildSummaries(
    market: MarketContext,
    subjects: {
      readonly products: readonly Id<'Product'>[];
      readonly sellers: readonly Id<'Seller'>[];
    },
    now: Temporal.Instant,
  ) {
    const products = [...new Set(subjects.products)];
    const sellers = [...new Set(subjects.sellers)];
    let written = 0;
    if (products.length > 0) {
      const groups = await this.productGroups(market, products);
      const current = await this.currentSummaries(market, 'product', products);
      for (const productId of products) {
        written += await this.writeSummary(
          market,
          'product',
          productId,
          summariseStarGroups(groups.get(productId) ?? []),
          null,
          now,
          current.get(productId),
        );
      }
      written += await this.rebuildTagCounts(market, products, now);
    }
    if (sellers.length > 0) {
      const groups = await this.sellerGroups(market, sellers);
      const current = await this.currentSummaries(market, 'seller', sellers);
      for (const sellerId of sellers) {
        const summary = summariseSellerGroups(groups.get(sellerId) ?? []);
        written += await this.writeSummary(
          market,
          'seller',
          sellerId,
          summary,
          summary,
          now,
          current.get(sellerId),
        );
      }
    }
    return written;
  }

  async summarySubjects(market: MarketContext) {
    const tx = this.prisma.tx(market);
    const [stored, productRows, sellerRows] = await Promise.all([
      tx.reviewsRatingSummary.findMany({
        where: { marketId: market.marketId },
        select: { subjectKind: true, subjectId: true },
      }),
      tx.reviewsProductReview.groupBy({
        by: ['productId'],
        where: { marketId: market.marketId, status: 'published' },
      }),
      tx.reviewsSellerRating.groupBy({
        by: ['sellerId'],
        where: { marketId: market.marketId, status: 'published' },
      }),
    ]);
    const products = new Set<string>(productRows.map((row) => row.productId));
    const sellers = new Set<string>(sellerRows.map((row) => row.sellerId));
    for (const row of stored) {
      (row.subjectKind === 'product' ? products : sellers).add(row.subjectId);
    }
    // Sorted, so two overlapping runs lock the rows in the same order and cannot deadlock.
    return {
      products: [...products].sort() as Id<'Product'>[],
      sellers: [...sellers].sort() as Id<'Seller'>[],
    };
  }

  /**
   * Rebuilds the quick tag counts of the products (reviews v2 phase 3): counted from the tags of
   * their published reviews, and a product's rows are written again only when a count changed.
   * Reads the published tagged reviews of the products, through the public list index.
   */
  private async rebuildTagCounts(
    market: MarketContext,
    products: readonly string[],
    now: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const [tagged, stored] = await Promise.all([
      tx.reviewsProductReview.findMany({
        where: {
          marketId: market.marketId,
          status: 'published',
          productId: { in: [...products] },
          NOT: { tags: { isEmpty: true } },
        },
        select: { productId: true, tags: true },
      }),
      tx.reviewsTagCount.findMany({
        where: { marketId: market.marketId, productId: { in: [...products] } },
        select: { productId: true, tagCode: true, count: true },
      }),
    ]);
    const key = (productId: string, tag: string) => `${productId} ${tag}`;
    const fresh = new Map<string, number>();
    for (const row of tagged) {
      for (const tag of new Set(row.tags)) {
        fresh.set(key(row.productId, tag), (fresh.get(key(row.productId, tag)) ?? 0) + 1);
      }
    }
    const old = new Map(stored.map((row) => [key(row.productId, row.tagCode), row.count]));
    const changed = products.filter((productId) => {
      const mine = (map: Map<string, number>) =>
        [...map].filter(([k]) => k.startsWith(`${productId} `));
      const before = mine(old);
      const after = mine(fresh);
      return before.length !== after.length || after.some(([k, n]) => old.get(k) !== n);
    });
    if (changed.length === 0) return 0;
    await tx.reviewsTagCount.deleteMany({
      where: { marketId: market.marketId, productId: { in: changed } },
    });
    const rows = [...fresh]
      .map(([k, count]) => ({ productId: k.split(' ')[0]!, tagCode: k.split(' ')[1]!, count }))
      .filter((row) => changed.includes(row.productId));
    if (rows.length > 0) {
      await tx.reviewsTagCount.createMany({
        data: rows.map((row) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          ...row,
          rebuiltAt: toDate(now),
        })),
      });
    }
    return changed.length;
  }

  private async productGroups(market: MarketContext, productIds: readonly string[] | null) {
    const rows = await this.prisma.tx(market).reviewsProductReview.groupBy({
      by: ['productId', 'rating'],
      where: {
        marketId: market.marketId,
        status: 'published',
        ...(productIds === null ? {} : { productId: { in: [...productIds] } }),
      },
      _count: { _all: true },
    });
    const byProduct = new Map<string, { rating: number; count: number }[]>();
    for (const row of rows) {
      const list = byProduct.get(row.productId) ?? [];
      list.push({ rating: row.rating, count: row._count._all });
      byProduct.set(row.productId, list);
    }
    return byProduct;
  }

  private async sellerGroups(market: MarketContext, sellerIds: readonly string[] | null) {
    const rows = await this.prisma.tx(market).reviewsSellerRating.groupBy({
      by: ['sellerId', 'satisfaction', 'asDescribed', 'arrivedOk'],
      where: {
        marketId: market.marketId,
        status: 'published',
        ...(sellerIds === null ? {} : { sellerId: { in: [...sellerIds] } }),
      },
      _count: { _all: true },
    });
    const bySeller = new Map<
      string,
      {
        satisfaction: number;
        asDescribed: boolean | null;
        arrivedOk: boolean | null;
        count: number;
      }[]
    >();
    for (const row of rows) {
      const list = bySeller.get(row.sellerId) ?? [];
      list.push({
        satisfaction: row.satisfaction,
        asDescribed: row.asDescribed,
        arrivedOk: row.arrivedOk,
        count: row._count._all,
      });
      bySeller.set(row.sellerId, list);
    }
    return bySeller;
  }

  /** The stored rows of a batch of subjects, in one query. */
  private async currentSummaries(
    market: MarketContext,
    kind: 'product' | 'seller',
    subjectIds: readonly string[],
  ) {
    const rows = await this.prisma.tx(market).reviewsRatingSummary.findMany({
      where: { marketId: market.marketId, subjectKind: kind, subjectId: { in: [...subjectIds] } },
    });
    return new Map<string, SummaryRow>(rows.map((row) => [row.subjectId, row]));
  }

  /**
   * Insert-or-change of one summary row; a row whose numbers already match is left alone (no
   * write, no `rebuilt_at` bump). Returns 1 when it wrote, else 0.
   */
  private async writeSummary(
    market: MarketContext,
    kind: 'product' | 'seller',
    subjectId: string,
    stars: StarSummary,
    seller: SellerSummary | null,
    now: Temporal.Instant,
    current: SummaryRow | undefined,
  ) {
    const tx = this.prisma.tx(market);
    const columns = summaryColumns(stars, seller, now);
    const numbers: Partial<typeof columns> = { ...columns };
    delete numbers.rebuiltAt;
    const where = { marketId: market.marketId, subjectKind: kind, subjectId };
    if (current !== undefined) {
      const same = (Object.keys(numbers) as (keyof typeof numbers)[]).every(
        (key) => current[key] === numbers[key],
      );
      if (same) return 0;
    }
    await tx.reviewsRatingSummary.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          subjectKind: kind,
          subjectId,
          ...columns,
        },
      ],
      skipDuplicates: true,
    });
    await tx.reviewsRatingSummary.updateMany({ where, data: columns });
    return 1;
  }

  // ---- account deletion ---------------------------------------------------------------------

  async detachAccount(market: MarketContext, accountId: Id<'Account'>) {
    const tx = this.prisma.tx(market);
    const reviews = await tx.reviewsProductReview.updateMany({
      where: { marketId: market.marketId, accountId },
      data: { accountId: null, lastSellerOrderId: null },
    });
    const ratings = await tx.reviewsSellerRating.updateMany({
      where: { marketId: market.marketId, accountId },
      data: { accountId: null, sellerOrderId: null },
    });
    // The person's helpful votes go with the person (their triggers take the counts down).
    await tx.reviewsHelpfulVote.deleteMany({ where: { marketId: market.marketId, accountId } });
    return { reviews: reviews.count, ratings: ratings.count };
  }

  // ---- seller health feed -------------------------------------------------------------------

  async countPublishedForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windows: readonly ReviewWindow[],
  ) {
    if (windows.length === 0) return [];
    const first = windows.reduce(
      (a, w) => (Temporal.Instant.compare(w.from, a) < 0 ? w.from : a),
      windows[0]!.from,
    );
    const last = windows.reduce(
      (a, w) => (Temporal.Instant.compare(w.to, a) > 0 ? w.to : a),
      windows[0]!.to,
    );
    const rows = await this.prisma.tx(market).reviewsProductReview.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        status: 'published',
        publishedAt: { gte: toDate(first), lt: toDate(last) },
      },
      select: { publishedAt: true, rating: true },
      take: SELLER_HEALTH_ROW_CAP + 1,
    });
    // A cut-off count would be a wrong score, so a seller past the cap fails the read instead.
    if (rows.length > SELLER_HEALTH_ROW_CAP) {
      throw new RangeError('reviews.seller-health: too many reviews in the windows');
    }
    const out = windows.map(() => ({ reviews: 0, starsSum: 0 }));
    for (const row of rows) {
      if (row.publishedAt === null) continue;
      const at = fromDate(row.publishedAt);
      windows.forEach((w, index) => {
        if (Temporal.Instant.compare(at, w.from) >= 0 && Temporal.Instant.compare(at, w.to) < 0) {
          const slot = out[index]!;
          out[index] = { reviews: slot.reviews + 1, starsSum: slot.starsSum + row.rating };
        }
      });
    }
    return out;
  }

  // ---- admin dashboard ----------------------------------------------------------------------

  async countPublishedForMarket(market: MarketContext, windows: readonly ReviewWindow[]) {
    const tx = this.prisma.tx(market);
    return Promise.all(
      windows.map(async (w) => {
        const rows = await tx.reviewsProductReview.groupBy({
          by: ['rating'],
          where: {
            marketId: market.marketId,
            status: 'published',
            publishedAt: { gte: toDate(w.from), lt: toDate(w.to) },
          },
          _count: { _all: true },
        });
        const histogram: [number, number, number, number, number] = [0, 0, 0, 0, 0];
        let reviews = 0;
        let starsSum = 0;
        for (const row of rows) {
          if (row.rating < 1 || row.rating > 5) continue;
          histogram[row.rating - 1] = row._count._all;
          reviews += row._count._all;
          starsSum += row.rating * row._count._all;
        }
        return { reviews, starsSum, histogram };
      }),
    );
  }
}

/** The most published reviews of one seller read for the health windows (a few days). */
const SELLER_HEALTH_ROW_CAP = 20_000;
