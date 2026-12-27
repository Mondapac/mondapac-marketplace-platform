import { randomUUID } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../src/platform/authz';
import { LiveBlockedWords } from '../../src/platform/content-filter/live-blocked-words';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';
import type { CatalogFacade } from '../../src/modules/catalog';
import type { DeliveredSellerOrder, OrderingFacade } from '../../src/modules/ordering';
import type { ReviewsSettingsSource } from '../../src/modules/reviews/application/ports/reviews-settings-source';
import type {
  ModerationDetailRecord,
  NewModerationAction,
  QueueCursor,
  QueueRow,
  NewReportRecord,
  NewSignal,
  ProductRatingTotal,
  ProductReviewRecord,
  PublishedReviewRef,
  ReplyRecord,
  SellerReviewRow,
  ReviewCursor,
  SellerReviewCursor,
  ReviewRepository,
  ReviewWindow,
  ReviewSort,
  SellerRatingRecord,
  StoredSellerSummary,
  StoredStarSummary,
} from '../../src/modules/reviews/application/ports/review.repository';
import type { ReviewerNames } from '../../src/modules/reviews/application/ports/reviewer-names';
import type {
  LeavingPhoto,
  NewReviewPhoto,
  ReviewPhotoLookup,
  ReviewPhotoRecord,
  ReviewPhotoRepository,
  StripPhotoRecord,
} from '../../src/modules/reviews/application/ports/review-photo.repository';
import type {
  PreparedReviewPhotoRendition,
  ReviewPhotoFiles,
  ReviewPhotoRefusalCode,
} from '../../src/modules/reviews/application/ports/review-photo-files';
import type { SellerAffinity } from '../../src/modules/reviews/application/ports/seller-affinity';
import type { SellerOverlapSource } from '../../src/modules/reviews/application/ports/seller-overlap';
import type { OverlapAnswers } from '../../src/modules/reviews/domain/seller-overlap';
import type { QueueTab } from '../../src/modules/reviews/domain/moderation';
import {
  compareModeration,
  EMPTY_MODERATION_FILTER,
  moderationMatches,
  type MODERATION_LIST_VIEWS,
  type ModerationFilter,
  type ModerationSort,
  type ModerationSubject,
} from '../../src/modules/reviews/domain/moderation-list';
import type {
  ReplyTemplateRecord,
  ReplyTemplateRepository,
} from '../../src/modules/reviews/application/ports/reply-template.repository';
import { isPublic, type SellerRatingReason } from '../../src/modules/reviews/domain/rules';
import {
  compareSellerReviews,
  EMPTY_SELLER_REVIEW_FILTER,
  sellerReviewMatches,
  sellerReviewViewFilter,
  type SELLER_REVIEW_VIEWS,
  type SellerReviewFilter,
  type SellerReviewSort,
} from '../../src/modules/reviews/domain/seller-review-list';
import {
  summariseSellerGroups,
  summariseStarGroups,
} from '../../src/modules/reviews/domain/summary';

/**
 * The review tables in memory with the rules the tables enforce: one review per account and
 * product, one rating per seller order, an insert-only log and signal list, summaries rebuilt
 * from the published source rows only.
 */
export class MemoryReviews implements ReviewRepository {
  readonly productReviews = new Map<string, ProductReviewRecord>();
  readonly sellerRatings = new Map<string, SellerRatingRecord>();
  readonly replies = new Map<string, ReplyRecord>();
  readonly sellerReports: NewReportRecord[] = [];
  readonly actions: NewModerationAction[] = [];
  readonly signals: NewSignal[] = [];
  readonly productSummaries = new Map<string, StoredStarSummary>();
  readonly sellerSummaries = new Map<string, StoredSellerSummary>();
  /** The photos (reviews v2 phase 6), for the list's "with photos" filter; set by MemoryReviewPhotos. */
  photos: MemoryReviewPhotos | null = null;

  private reviewsOf(accountId: Id<'Account'>) {
    return [...this.productReviews.values()].filter((r) => r.accountId === accountId);
  }

  findOwnProductReview(_m: MarketContext, accountId: Id<'Account'>, productId: Id<'Product'>) {
    return Promise.resolve(
      this.reviewsOf(accountId).find((r) => r.productId === productId) ?? null,
    );
  }
  findOwnProductReviewById(_m: MarketContext, accountId: Id<'Account'>, id: Id<'ProductReview'>) {
    const found = this.productReviews.get(id);
    return Promise.resolve(found !== undefined && found.accountId === accountId ? found : null);
  }
  insertProductReviewIfAbsent(_m: MarketContext, record: ProductReviewRecord) {
    const taken = this.reviewsOf(record.accountId as Id<'Account'>).some(
      (r) => r.productId === record.productId,
    );
    if (taken) return Promise.resolve(false);
    this.productReviews.set(record.id, record);
    return Promise.resolve(true);
  }
  saveProductReview(
    _m: MarketContext,
    record: ProductReviewRecord,
    expectedStatus: ProductReviewRecord['status'],
  ): Promise<'saved' | 'stale'> {
    const stored = this.productReviews.get(record.id);
    if (stored === undefined || stored.status !== expectedStatus) return Promise.resolve('stale');
    // As the store: only a held review keeps the time to check it by.
    const checkDueAt = record.status === 'held' ? (record.checkDueAt ?? null) : null;
    this.productReviews.set(record.id, { ...record, checkDueAt });
    return Promise.resolve('saved');
  }
  /** The order of lock and count calls, to show the lock comes first. */
  readonly limitCalls: string[] = [];
  lockAccount(_m: MarketContext, accountId: Id<'Account'>) {
    this.limitCalls.push(`lock:${accountId}`);
    return Promise.resolve();
  }
  countSubmissionsSince(_m: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    this.limitCalls.push(`count:${accountId}`);
    const at = (t: Temporal.Instant) => Temporal.Instant.compare(t, since) >= 0;
    const own = new Set(this.reviewsOf(accountId).map((r) => r.id));
    const actions = this.actions.filter(
      (a) =>
        own.has(a.reviewId) &&
        at(a.at) &&
        a.actorAccountId === null &&
        ['publish', 'auto-hold', 'author-edit', 'author-delete'].includes(a.action),
    ).length;
    const ratings = [...this.sellerRatings.values()].filter(
      (r) => r.accountId === accountId && at(r.createdAt),
    ).length;
    return Promise.resolve(actions + ratings);
  }
  wasDeletedAfterModeration(_m: MarketContext, reviewId: Id<'ProductReview'>) {
    return Promise.resolve(
      this.actions.some(
        (a) =>
          a.reviewId === reviewId &&
          a.action === 'author-delete' &&
          (a.fromStatus === 'hidden' || a.fromStatus === 'removed'),
      ),
    );
  }
  countFirstTimeReviewersOfSeller(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    exceptAccountId: Id<'Account'>,
    cap: number,
  ) {
    const rows = [...this.productReviews.values(), ...this.sellerRatings.values()];
    const recent = new Set<Id<'Account'>>();
    for (const row of rows) {
      if (
        row.sellerId !== sellerId ||
        row.accountId === null ||
        row.accountId === exceptAccountId
      ) {
        continue;
      }
      if (row.createdAt.epochMilliseconds >= since.epochMilliseconds) recent.add(row.accountId);
    }
    let fresh = 0;
    for (const accountId of recent) {
      const earlier = rows.some(
        (row) =>
          row.accountId === accountId && row.createdAt.epochMilliseconds < since.epochMilliseconds,
      );
      if (!earlier) fresh += 1;
    }
    return Promise.resolve(Math.min(fresh, cap));
  }

  latestHideReasons(_m: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    const reasons = new Map<Id<'ProductReview'>, string>();
    for (const action of this.actions) {
      if (
        reviewIds.includes(action.reviewId) &&
        (action.action === 'hide' || action.action === 'remove') &&
        action.actorAccountId !== null
      ) {
        reasons.set(action.reviewId, action.reasonCode);
      }
    }
    return Promise.resolve(reasons);
  }
  listOwnProductReviews(_m: MarketContext, accountId: Id<'Account'>, limit: number) {
    return Promise.resolve(
      this.reviewsOf(accountId)
        .filter((r) => r.status !== 'deleted-by-author')
        .sort((a, b) => b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds)
        .slice(0, limit),
    );
  }
  reviewedProductIds(
    _m: MarketContext,
    accountId: Id<'Account'>,
    productIds: readonly Id<'Product'>[],
  ) {
    return Promise.resolve(
      new Set(
        this.reviewsOf(accountId)
          .filter((r) => r.status !== 'deleted-by-author' && productIds.includes(r.productId))
          .map((r) => r.productId),
      ),
    );
  }
  /** Helpful votes by review id: the accounts that voted, with when. */
  readonly votes = new Map<string, Map<string, Temporal.Instant>>();
  helpfulCountOf(reviewId: string): number {
    return this.votes.get(reviewId)?.size ?? 0;
  }
  listPublishedProductReviews(
    _m: MarketContext,
    productId: Id<'Product'>,
    query: {
      sort: ReviewSort;
      stars: number | null;
      tag?: string | null;
      withPhotos?: boolean;
      after: ReviewCursor | null;
      limit: number;
    },
  ) {
    const published = (r: ProductReviewRecord) => r.publishedAt!.epochMilliseconds;
    const votes = (r: ProductReviewRecord) => this.helpfulCountOf(r.id);
    const order = (a: ProductReviewRecord, b: ProductReviewRecord) =>
      (query.sort === 'helpful' ? votes(b) - votes(a) : 0) ||
      published(b) - published(a) ||
      (a.id < b.id ? 1 : -1);
    const rows = [...this.productReviews.values()]
      .filter((r) => r.productId === productId && isPublic(r.status) && r.publishedAt !== null)
      .filter((r) => query.stars === null || r.rating === query.stars)
      .filter((r) => query.tag === undefined || query.tag === null || r.tags.includes(query.tag))
      .filter((r) => query.withPhotos !== true || (this.photos?.hasActive(r.id) ?? false))
      .sort(order);
    const after = query.after;
    const rest =
      after === null
        ? rows
        : rows.filter((r) => {
            // Strictly after the cursor row in the sort order.
            if (query.sort === 'helpful' && votes(r) !== after.helpfulCount) {
              return votes(r) < after.helpfulCount;
            }
            return (
              published(r) < after.publishedAt.epochMilliseconds ||
              (published(r) === after.publishedAt.epochMilliseconds && r.id < after.id)
            );
          });
    return Promise.resolve(
      rest.slice(0, query.limit).map((r) => ({
        ...r,
        publicId: this.publicIdOf(r.id),
        helpfulCount: this.helpfulCountOf(r.id),
        reply: this.publicReplyOf(r.id),
      })),
    );
  }
  private publicReplyOf(reviewId: string) {
    const reply = [...this.replies.values()].find(
      (x) => x.reviewId === reviewId && x.status === 'published',
    );
    return reply === undefined
      ? null
      : {
          sellerId: reply.sellerId,
          body: reply.body,
          createdAt: reply.createdAt,
          editedAt: reply.editedAt,
        };
  }
  /** A random version 4 id per review, as the database default makes it. */
  readonly publicIds = new Map<string, string>();
  publicIdOf(reviewId: string): string {
    let found = this.publicIds.get(reviewId);
    if (found === undefined) {
      found = randomUUID();
      this.publicIds.set(reviewId, found);
    }
    return found;
  }
  findPublicCursor(_m: MarketContext, productId: Id<'Product'>, publicId: string) {
    const found = [...this.productReviews.values()].find(
      (r) => r.productId === productId && this.publicIdOf(r.id) === publicId,
    );
    return Promise.resolve(
      found === undefined || found.publishedAt === null
        ? null
        : {
            publishedAt: found.publishedAt,
            id: found.id,
            helpfulCount: this.helpfulCountOf(found.id),
          },
    );
  }
  findPublishedByPublicId(_m: MarketContext, publicId: string): Promise<PublishedReviewRef | null> {
    const found = [...this.productReviews.values()].find(
      (r) => this.publicIdOf(r.id) === publicId && isPublic(r.status),
    );
    return Promise.resolve(
      found === undefined
        ? null
        : {
            id: found.id,
            productId: found.productId,
            sellerId: found.sellerId,
            accountId: found.accountId,
            helpfulCount: this.helpfulCountOf(found.id),
          },
    );
  }
  insertHelpfulVote(
    _m: MarketContext,
    reviewId: Id<'ProductReview'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ) {
    const voters = this.votes.get(reviewId) ?? new Map<string, Temporal.Instant>();
    if (voters.has(accountId)) return Promise.resolve(false);
    voters.set(accountId, at);
    this.votes.set(reviewId, voters);
    return Promise.resolve(true);
  }
  deleteHelpfulVote(_m: MarketContext, reviewId: Id<'ProductReview'>, accountId: Id<'Account'>) {
    return Promise.resolve(this.votes.get(reviewId)?.delete(accountId) ?? false);
  }
  readHelpfulCount(_m: MarketContext, reviewId: Id<'ProductReview'>) {
    return Promise.resolve(this.helpfulCountOf(reviewId));
  }
  countHelpfulVotesSince(_m: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    let count = 0;
    for (const voters of this.votes.values()) {
      const at = voters.get(accountId);
      if (at !== undefined && Temporal.Instant.compare(at, since) >= 0) count += 1;
    }
    return Promise.resolve(count);
  }
  listProductRatingTotals(_m: MarketContext, after: Id<'Product'> | null, limit: number) {
    const totals: ProductRatingTotal[] = [...this.productSummaries]
      .filter(([, summary]) => summary.count > 0)
      .map(([productId, summary]) => ({
        productId: productId as Id<'Product'>,
        count: summary.count,
        sum: summary.sum,
      }))
      .filter((total) => after === null || total.productId > after)
      .sort((a, b) => (a.productId < b.productId ? -1 : 1));
    return Promise.resolve(totals.slice(0, limit));
  }
  private rowOf(review: ProductReviewRecord, sellerId: Id<'Seller'>): SellerReviewRow {
    return {
      review,
      // Only the asking shop's own reply, as the store answers it.
      reply:
        [...this.replies.values()].find(
          (r) => r.reviewId === review.id && r.sellerId === sellerId && r.status !== 'superseded',
        ) ?? null,
    };
  }
  listSellerReviews(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    query: { readonly after: SellerReviewCursor | null; readonly limit: number },
  ) {
    const rows = [...this.productReviews.values()]
      .filter((r) => r.sellerId === sellerId && r.status === 'published' && r.publishedAt !== null)
      .sort(
        (a, b) =>
          Temporal.Instant.compare(b.publishedAt!, a.publishedAt!) || (a.id < b.id ? 1 : -1),
      )
      .filter(
        (r) =>
          query.after === null ||
          Temporal.Instant.compare(r.publishedAt!, query.after.publishedAt) < 0 ||
          (r.publishedAt!.equals(query.after.publishedAt) && r.id < query.after.id),
      )
      .slice(0, query.limit);
    return Promise.resolve(rows.map((r) => this.rowOf(r, sellerId)));
  }
  private sellerSubjects(sellerId: Id<'Seller'>) {
    return [...this.productReviews.values()]
      .filter((r) => r.sellerId === sellerId && r.status === 'published')
      .map((r) => {
        const row = this.rowOf(r, sellerId);
        return {
          row,
          subject: {
            id: r.id,
            productId: r.productId,
            offerId: r.offerId,
            orderRef: r.lastSellerOrderId,
            rating: r.rating,
            title: r.title,
            body: r.body,
            publishedAt: r.publishedAt,
            hasReply: [...this.replies.values()].some(
              (reply) =>
                reply.reviewId === r.id &&
                reply.sellerId === sellerId &&
                reply.status === 'published',
            ),
          },
        };
      });
  }
  listSellerStatsReviews(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    limit: number,
  ) {
    return Promise.resolve(
      [...this.productReviews.values()]
        .filter(
          (r) =>
            r.sellerId === sellerId &&
            r.status === 'published' &&
            r.publishedAt !== null &&
            Temporal.Instant.compare(r.publishedAt, since) >= 0,
        )
        .sort((a, b) => b.publishedAt!.epochMilliseconds - a.publishedAt!.epochMilliseconds)
        .slice(0, limit)
        .map((r) => ({
          rating: r.rating,
          publishedAt: r.publishedAt!,
          repliedAt:
            [...this.replies.values()].find(
              (x) => x.reviewId === r.id && x.sellerId === sellerId && x.status === 'published',
            )?.createdAt ?? null,
        })),
    );
  }
  groupSellerArrivalSince(_m: MarketContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    const groups = new Map<
      string,
      { arrivedOk: boolean | null; reasonCode: SellerRatingReason | null; count: number }
    >();
    for (const r of this.sellerRatings.values()) {
      if (
        r.sellerId !== sellerId ||
        r.status !== 'published' ||
        Temporal.Instant.compare(r.createdAt, since) < 0
      ) {
        continue;
      }
      const key = `${String(r.arrivedOk)}|${String(r.reasonCode)}`;
      const found = groups.get(key);
      if (found === undefined) {
        groups.set(key, { arrivedOk: r.arrivedOk, reasonCode: r.reasonCode, count: 1 });
      } else found.count += 1;
    }
    return Promise.resolve([...groups.values()]);
  }
  querySellerReviews(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerReviewFilter,
    sort: SellerReviewSort,
    offset: number,
    limit: number,
  ) {
    return Promise.resolve(
      this.sellerSubjects(sellerId)
        .filter((x) => sellerReviewMatches(x.subject, filter))
        .sort((a, b) => compareSellerReviews(a.subject, b.subject, sort))
        .slice(offset, offset + limit)
        .map((x) => x.row),
    );
  }
  countSellerReviewsWhere(_m: MarketContext, sellerId: Id<'Seller'>, filter: SellerReviewFilter) {
    return Promise.resolve(
      this.sellerSubjects(sellerId).filter((x) => sellerReviewMatches(x.subject, filter)).length,
    );
  }
  sellerReviewViewCounts(_m: MarketContext, sellerId: Id<'Seller'>) {
    const all = this.sellerSubjects(sellerId);
    const count = (view: (typeof SELLER_REVIEW_VIEWS)[number]) =>
      all.filter((x) =>
        sellerReviewMatches(x.subject, {
          ...EMPTY_SELLER_REVIEW_FILTER,
          ...sellerReviewViewFilter(view),
        }),
      ).length;
    return Promise.resolve({
      all: count('all'),
      unanswered: count('unanswered'),
      answered: count('answered'),
      low: count('low'),
    });
  }
  findSellerReviewsByIds(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    reviewIds: readonly Id<'ProductReview'>[],
  ) {
    return Promise.resolve(
      this.sellerSubjects(sellerId)
        .filter((x) => reviewIds.includes(x.row.review.id))
        .map((x) => x.row),
    );
  }
  findSellerReview(_m: MarketContext, sellerId: Id<'Seller'>, reviewId: Id<'ProductReview'>) {
    const found = this.productReviews.get(reviewId);
    return Promise.resolve(
      found !== undefined && found.sellerId === sellerId ? this.rowOf(found, sellerId) : null,
    );
  }
  supersedeReplies(
    _m: MarketContext,
    reviewId: Id<'ProductReview'>,
    exceptSellerId: Id<'Seller'> | null,
  ) {
    let changed = 0;
    for (const r of this.replies.values()) {
      if (r.reviewId === reviewId && r.status === 'published' && r.sellerId !== exceptSellerId) {
        this.replies.set(r.id, { ...r, status: 'superseded' });
        changed += 1;
      }
    }
    return Promise.resolve(changed);
  }
  lockPublishedReviewOf(_m: MarketContext, sellerId: Id<'Seller'>, reviewId: Id<'ProductReview'>) {
    const found = this.productReviews.get(reviewId);
    return Promise.resolve(
      found !== undefined && found.sellerId === sellerId && found.status === 'published',
    );
  }
  insertReplyIfAbsent(_m: MarketContext, reply: ReplyRecord) {
    // The partial unique index: one live (not superseded) reply per review.
    if (
      [...this.replies.values()].some(
        (r) => r.reviewId === reply.reviewId && r.status === 'published',
      )
    ) {
      return Promise.resolve(false);
    }
    this.replies.set(reply.id, reply);
    return Promise.resolve(true);
  }
  saveReply(_m: MarketContext, reply: ReplyRecord) {
    const stored = this.replies.get(reply.id);
    if (stored?.sellerId === reply.sellerId && stored.status === 'published') {
      this.replies.set(reply.id, { ...stored, body: reply.body, editedAt: reply.editedAt });
    }
    return Promise.resolve();
  }
  insertReportIfAbsent(_m: MarketContext, report: NewReportRecord) {
    if (
      this.sellerReports.some(
        (r) => r.reviewId === report.reviewId && r.reporterAccountId === report.reporterAccountId,
      )
    ) {
      return Promise.resolve(false);
    }
    this.sellerReports.push(report);
    this.reportStatus.set(report.id, report.status ?? 'open');
    return Promise.resolve(true);
  }
  reopenReport(
    _m: MarketContext,
    report: Pick<NewReportRecord, 'reviewId' | 'reporterAccountId' | 'reasonCode'>,
  ) {
    const index = this.sellerReports.findIndex(
      (r) => r.reviewId === report.reviewId && r.reporterAccountId === report.reporterAccountId,
    );
    if (index >= 0) {
      const row = { ...this.sellerReports[index]!, reasonCode: report.reasonCode };
      this.sellerReports[index] = row;
      this.reportStatus.set(row.id, 'open');
    }
    return Promise.resolve();
  }
  /** The status of each report row by id (`sellerReports` holds the buyers' reports too). */
  readonly reportStatus = new Map<string, 'waiting' | 'open' | 'dismissed' | 'actioned'>();
  lockPublishedReview(_m: MarketContext, reviewId: Id<'ProductReview'>) {
    return Promise.resolve(this.productReviews.get(reviewId)?.status === 'published');
  }
  reportStateOf(_m: MarketContext, reviewId: Id<'ProductReview'>) {
    const of = (status: string) =>
      this.sellerReports.filter(
        (r) => r.reviewId === reviewId && this.reportStatus.get(r.id) === status,
      ).length;
    return Promise.resolve({ open: of('open'), waiting: of('waiting') });
  }
  openWaitingReports(_m: MarketContext, reviewId: Id<'ProductReview'>) {
    let changed = 0;
    for (const r of this.sellerReports) {
      if (r.reviewId === reviewId && this.reportStatus.get(r.id) === 'waiting') {
        this.reportStatus.set(r.id, 'open');
        changed += 1;
      }
    }
    return Promise.resolve(changed);
  }
  countReportsSince(_m: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    return Promise.resolve(
      this.sellerReports.filter(
        (r) =>
          r.reporterAccountId === accountId && Temporal.Instant.compare(r.createdAt, since) >= 0,
      ).length,
    );
  }
  insertSellerRatingIfAbsent(_m: MarketContext, record: SellerRatingRecord) {
    if ([...this.sellerRatings.values()].some((r) => r.sellerOrderId === record.sellerOrderId)) {
      return Promise.resolve(false);
    }
    this.sellerRatings.set(record.id, record);
    return Promise.resolve(true);
  }
  listOwnSellerRatings(_m: MarketContext, accountId: Id<'Account'>, limit: number) {
    return Promise.resolve(
      [...this.sellerRatings.values()].filter((r) => r.accountId === accountId).slice(0, limit),
    );
  }
  reviewedSellerOrder(
    _m: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderId: Id<'SellerOrder'>,
  ) {
    return Promise.resolve(
      this.reviewsOf(accountId).some(
        (r) => r.status !== 'deleted-by-author' && r.lastSellerOrderId === sellerOrderId,
      ) ||
        [...this.sellerRatings.values()].some(
          (r) => r.accountId === accountId && r.sellerOrderId === sellerOrderId,
        ),
    );
  }

  recentlyHelpfulReviews(
    _m: MarketContext,
    query: {
      readonly since: Temporal.Instant;
      readonly after: Id<'ProductReview'> | null;
      readonly limit: number;
    },
  ) {
    const recent = (id: string) =>
      [...(this.votes.get(id)?.values() ?? [])].some(
        (at) => Temporal.Instant.compare(at, query.since) >= 0,
      );
    return Promise.resolve(
      [...this.productReviews.values()]
        .filter(
          (r) =>
            r.status === 'published' &&
            r.accountId !== null &&
            (query.after === null || r.id > query.after) &&
            this.helpfulCountOf(r.id) > 0 &&
            recent(r.id),
        )
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, query.limit)
        .map((r) => ({
          reviewId: r.id,
          productId: r.productId,
          accountId: r.accountId!,
          helpfulCount: this.helpfulCountOf(r.id),
        })),
    );
  }

  ratedSellerOrderIds(
    _m: MarketContext,
    accountId: Id<'Account'>,
    ids: readonly Id<'SellerOrder'>[],
  ) {
    return Promise.resolve(
      new Set(
        [...this.sellerRatings.values()]
          .filter((r) => r.accountId === accountId && ids.includes(r.sellerOrderId!))
          .map((r) => r.sellerOrderId!),
      ),
    );
  }
  /** Open reports by review id and reporter-less reason code. */
  readonly reports: {
    reviewId: string;
    reasonCode: string;
    status: 'open' | 'dismissed' | 'actioned';
  }[] = [];
  private tabOf(tab: QueueTab, review: ProductReviewRecord): boolean {
    if (tab === 'held') return review.status === 'held';
    if (tab === 'actioned') return review.status === 'hidden' || review.status === 'removed';
    return (
      ['published', 'held', 'hidden'].includes(review.status) &&
      this.reports.some((r) => r.reviewId === review.id && r.status === 'open')
    );
  }
  listModerationQueue(
    _m: MarketContext,
    query: { tab: QueueTab; after: QueueCursor | null; limit: number },
  ): Promise<readonly QueueRow[]> {
    const after = query.after;
    const rows = [...this.productReviews.values()]
      .filter((r) => this.tabOf(query.tab, r))
      .sort(
        (a, b) =>
          b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds || (a.id < b.id ? 1 : -1),
      )
      .filter(
        (r) =>
          after === null ||
          r.createdAt.epochMilliseconds < after.createdAt.epochMilliseconds ||
          (r.createdAt.epochMilliseconds === after.createdAt.epochMilliseconds && r.id < after.id),
      )
      .slice(0, query.limit);
    return Promise.resolve(
      rows.map((review) => ({
        review,
        openReports: this.reports.filter((r) => r.reviewId === review.id && r.status === 'open')
          .length,
        signalCodes: [
          ...new Set(this.signals.filter((s) => s.subjectId === review.id).map((s) => s.code)),
        ],
      })),
    );
  }
  private moderationSubjects(): { row: QueueRow; subject: ModerationSubject }[] {
    return [...this.productReviews.values()].map((review) => {
      const reasons = this.reports
        .filter((r) => r.reviewId === review.id && r.status === 'open')
        .map((r) => r.reasonCode);
      return {
        row: {
          review,
          openReports: reasons.length,
          signalCodes: [
            ...new Set(this.signals.filter((s) => s.subjectId === review.id).map((s) => s.code)),
          ],
        },
        subject: {
          id: review.id,
          productId: review.productId,
          offerId: review.offerId,
          sellerId: review.sellerId,
          rating: review.rating,
          title: review.title,
          body: review.body,
          status: review.status,
          createdAt: review.createdAt,
          openReportReasons: reasons,
        },
      };
    });
  }
  queryModerationList(
    _m: MarketContext,
    filter: ModerationFilter,
    sort: ModerationSort,
    offset: number,
    limit: number,
  ) {
    return Promise.resolve(
      this.moderationSubjects()
        .filter((x) => moderationMatches(x.subject, filter))
        .sort((a, b) => compareModeration(a.subject, b.subject, sort))
        .slice(offset, offset + limit)
        .map((x) => x.row),
    );
  }
  countModerationListWhere(_m: MarketContext, filter: ModerationFilter) {
    return Promise.resolve(
      this.moderationSubjects().filter((x) => moderationMatches(x.subject, filter)).length,
    );
  }
  moderationViewCounts() {
    const all = this.moderationSubjects();
    const count = (view: (typeof MODERATION_LIST_VIEWS)[number]) =>
      all.filter((x) => moderationMatches(x.subject, { ...EMPTY_MODERATION_FILTER, view })).length;
    return Promise.resolve({
      all: count('all'),
      held: count('held'),
      reported: count('reported'),
      actioned: count('actioned'),
    });
  }
  findModerationRowsByIds(_m: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    return Promise.resolve(
      this.moderationSubjects()
        .filter(
          (x) =>
            reviewIds.includes(x.row.review.id) &&
            moderationMatches(x.subject, EMPTY_MODERATION_FILTER),
        )
        .map((x) => x.row),
    );
  }
  countModerationQueue() {
    const all = [...this.productReviews.values()];
    const count = (tab: QueueTab) => all.filter((r) => this.tabOf(tab, r)).length;
    return Promise.resolve({
      held: count('held'),
      reported: count('reported'),
      actioned: count('actioned'),
    });
  }
  findForModeration(
    _m: MarketContext,
    reviewId: Id<'ProductReview'>,
  ): Promise<ModerationDetailRecord | null> {
    const review = this.productReviews.get(reviewId);
    if (review === undefined) return Promise.resolve(null);
    const counts = new Map<string, number>();
    for (const r of this.reports) {
      if (r.reviewId === reviewId && r.status === 'open') {
        counts.set(r.reasonCode, (counts.get(r.reasonCode) ?? 0) + 1);
      }
    }
    return Promise.resolve({
      review,
      openReports: [...counts].map(([reasonCode, count]) => ({ reasonCode, count })),
      signalCodes: [
        ...new Set(this.signals.filter((s) => s.subjectId === reviewId).map((s) => s.code)),
      ],
      history: this.actions
        .filter((a) => a.reviewId === reviewId)
        .map((a) => ({
          action: a.action,
          reasonCode: a.reasonCode,
          fromStatus: a.fromStatus,
          toStatus: a.toStatus,
          byModerator: a.actorAccountId !== null,
          at: a.at,
        })),
    });
  }
  lockSellerDisputes() {
    return Promise.resolve();
  }
  countDisputedSince(_m: MarketContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    const disputed = this.actions.filter(
      (a) =>
        a.action === 'hold' &&
        a.reasonCode === 'illness-disputed' &&
        Temporal.Instant.compare(a.at, since) >= 0 &&
        this.productReviews.get(a.reviewId)?.sellerId === sellerId,
    );
    return Promise.resolve(new Set(disputed.map((a) => a.reviewId)).size);
  }
  closeOpenReports(
    _m: MarketContext,
    reviewId: Id<'ProductReview'>,
    status: 'actioned' | 'dismissed',
    reasonCode?: string,
  ) {
    let changed = 0;
    for (const r of this.reports) {
      if (
        r.reviewId === reviewId &&
        r.status === 'open' &&
        (reasonCode === undefined || r.reasonCode === reasonCode)
      ) {
        r.status = status;
        changed += 1;
      }
    }
    return Promise.resolve(changed);
  }
  appendModerationAction(_m: MarketContext, action: NewModerationAction) {
    this.actions.push(action);
    return Promise.resolve();
  }
  appendSignals(_m: MarketContext, signals: readonly NewSignal[]) {
    this.signals.push(...signals);
    return Promise.resolve();
  }
  readProductSummary(_m: MarketContext, productId: Id<'Product'>) {
    return Promise.resolve(this.productSummaries.get(productId) ?? null);
  }
  /** Counted live from the published reviews (the database rebuilds them with the summary). */
  readTagCounts(_m: MarketContext, productId: Id<'Product'>) {
    const counts = new Map<string, number>();
    for (const review of this.productReviews.values()) {
      if (review.productId !== productId || review.status !== 'published') continue;
      for (const tag of review.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Promise.resolve([...counts].map(([tag, count]) => ({ tag, count })));
  }
  readProductSummaries(_m: MarketContext, productIds: readonly Id<'Product'>[]) {
    const found = new Map<Id<'Product'>, StoredStarSummary>();
    for (const productId of productIds) {
      const summary = this.productSummaries.get(productId);
      if (summary !== undefined) found.set(productId, summary);
    }
    return Promise.resolve(found);
  }
  readSellerSummary(_m: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.sellerSummaries.get(sellerId) ?? null);
  }
  /** Writes the summary only when its numbers changed; returns 1 when it wrote. */
  private store<T extends StoredStarSummary>(map: Map<string, T>, key: string, next: T): number {
    const old = map.get(key);
    const same =
      old !== undefined &&
      JSON.stringify({ ...old, rebuiltAt: null }) === JSON.stringify({ ...next, rebuiltAt: null });
    if (same) return 0;
    map.set(key, next);
    this.summaryWrites += 1;
    return 1;
  }
  summaryWrites = 0;
  private rebuildProduct(productId: Id<'Product'>, now: Temporal.Instant) {
    const byStar = new Map<number, number>();
    for (const r of this.productReviews.values()) {
      if (r.productId === productId && isPublic(r.status)) {
        byStar.set(r.rating, (byStar.get(r.rating) ?? 0) + 1);
      }
    }
    return this.store(this.productSummaries, productId, {
      ...summariseStarGroups([...byStar].map(([rating, count]) => ({ rating, count }))),
      rebuiltAt: now,
    });
  }
  private rebuildSeller(sellerId: Id<'Seller'>, now: Temporal.Instant) {
    const groups = new Map<
      string,
      {
        satisfaction: number;
        asDescribed: boolean | null;
        arrivedOk: boolean | null;
        count: number;
      }
    >();
    for (const r of this.sellerRatings.values()) {
      if (r.sellerId !== sellerId || r.status !== 'published') continue;
      const key = `${r.satisfaction}|${r.asDescribed}|${r.arrivedOk}`;
      const group = groups.get(key) ?? {
        satisfaction: r.satisfaction,
        asDescribed: r.asDescribed,
        arrivedOk: r.arrivedOk,
        count: 0,
      };
      group.count += 1;
      groups.set(key, group);
    }
    return this.store(this.sellerSummaries, sellerId, {
      ...summariseSellerGroups([...groups.values()]),
      rebuiltAt: now,
    });
  }
  rebuildSummaries(
    _m: MarketContext,
    subjects: { products: readonly Id<'Product'>[]; sellers: readonly Id<'Seller'>[] },
    now: Temporal.Instant,
  ) {
    let written = 0;
    subjects.products.forEach((p) => (written += this.rebuildProduct(p, now)));
    subjects.sellers.forEach((s) => (written += this.rebuildSeller(s, now)));
    return Promise.resolve(written);
  }
  summarySubjects() {
    return Promise.resolve({
      products: [
        ...new Set([
          ...this.productSummaries.keys(),
          ...[...this.productReviews.values()]
            .filter((r) => isPublic(r.status))
            .map((r) => r.productId),
        ]),
      ] as Id<'Product'>[],
      sellers: [
        ...new Set([
          ...this.sellerSummaries.keys(),
          ...[...this.sellerRatings.values()]
            .filter((r) => r.status === 'published')
            .map((r) => r.sellerId),
        ]),
      ] as Id<'Seller'>[],
    });
  }
  detachAccount(_m: MarketContext, accountId: Id<'Account'>) {
    for (const voters of this.votes.values()) voters.delete(accountId);
    let reviews = 0;
    let ratings = 0;
    for (const [key, r] of this.productReviews) {
      if (r.accountId === accountId) {
        this.productReviews.set(key, { ...r, accountId: null, lastSellerOrderId: null });
        reviews += 1;
      }
    }
    for (const [key, r] of this.sellerRatings) {
      if (r.accountId === accountId) {
        this.sellerRatings.set(key, { ...r, accountId: null, sellerOrderId: null });
        ratings += 1;
      }
    }
    return Promise.resolve({ reviews, ratings });
  }
  countPublishedForSeller(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    windows: readonly ReviewWindow[],
  ) {
    return Promise.resolve(
      windows.map((w) => {
        let reviews = 0;
        let starsSum = 0;
        for (const r of this.productReviews.values()) {
          const at = r.publishedAt;
          if (r.sellerId !== sellerId || r.status !== 'published' || at === null) continue;
          if (Temporal.Instant.compare(at, w.from) < 0 || Temporal.Instant.compare(at, w.to) >= 0) {
            continue;
          }
          reviews += 1;
          starsSum += r.rating;
        }
        return { reviews, starsSum };
      }),
    );
  }
  countPublishedForMarket(_m: MarketContext, windows: readonly ReviewWindow[]) {
    return Promise.resolve(
      windows.map((w) => {
        const histogram: [number, number, number, number, number] = [0, 0, 0, 0, 0];
        let reviews = 0;
        let starsSum = 0;
        for (const r of this.productReviews.values()) {
          const at = r.publishedAt;
          if (r.status !== 'published' || at === null) continue;
          if (Temporal.Instant.compare(at, w.from) < 0 || Temporal.Instant.compare(at, w.to) >= 0) {
            continue;
          }
          histogram[r.rating - 1] = histogram[r.rating - 1]! + 1;
          reviews += 1;
          starsSum += r.rating;
        }
        return { reviews, starsSum, histogram };
      }),
    );
  }
}

/** The test Markets' files, for the blocked words the settings facade answers before a seed. */
const STARTER_WORDS = new LiveBlockedWords(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);

/**
 * The Market's live review settings as the settings facade answers them (`code -> value` of the
 * rows an admin changed); none means every setting is at its initial value, so reviews are off.
 * `failing` answers null, as the facade does when the store cannot be read.
 */
export class MemoryReviewsSetting implements ReviewsSettingsSource {
  values: Record<string, string> = {};
  failing = false;
  reads = 0;
  read() {
    this.reads += 1;
    return Promise.resolve(this.failing ? null : { ...this.values });
  }
  /** Sets the Market's status (`reviews-status`). */
  status(status: 'off' | 'internal' | 'read-only' | 'on'): this {
    this.values['reviews-status'] = status;
    return this;
  }
  set(code: string, value: string): this {
    this.values[code] = value;
    return this;
  }
  /**
   * The Market's live blocked words (PR 1b) an admin added; `wordsFailing` answers null (a refusal
   * or a throw). The settings facade answers them after the Market file's list while the Market's
   * starter list is not seeded (unified blocked words phase 2), and so does this fake; `seeded`
   * answers the admins' words alone, as after the seed.
   */
  words: string[] = [];
  wordsFailing = false;
  seeded = false;
  blockedWords(context: CallContext) {
    if (this.wordsFailing) return Promise.resolve(null);
    const starter = this.seeded ? [] : STARTER_WORDS.terms(context.market, 'reviews');
    return Promise.resolve([...new Set([...starter, ...this.words])]);
  }
}

/** Ordering's delivered seller orders per account, as the facade would answer them. */
export class FakeDeliveries {
  readonly byAccount = new Map<string, DeliveredSellerOrder[]>();
  failing = false;
  calls = 0;

  /** A delivered seller order; by default delivered (not Pickup) and nothing refunded. */
  add(
    accountId: Id<'Account'>,
    order: Omit<DeliveredSellerOrder, 'pickup' | 'refundedOfferIds'> &
      Partial<Pick<DeliveredSellerOrder, 'pickup' | 'refundedOfferIds'>>,
  ): void {
    this.byAccount.set(accountId, [
      ...(this.byAccount.get(accountId) ?? []),
      { pickup: false, refundedOfferIds: [], ...order },
    ]);
  }

  facade(): OrderingFacade {
    return {
      myDeliveredSellerOrders: (
        context: CallContext,
        query: { deliveredSince: Temporal.Instant; sellerOrderId?: Id<'SellerOrder'> },
      ) => {
        this.calls += 1;
        if (this.failing) return Promise.resolve({ ok: false, error: { code: 'access.denied' } });
        const actor = context.actor;
        const own =
          actor.kind === 'authenticated' ? (this.byAccount.get(actor.accountId) ?? []) : [];
        return Promise.resolve(
          ok(
            own.filter(
              (o) =>
                Temporal.Instant.compare(o.deliveredAt, query.deliveredSince) >= 0 &&
                (query.sellerOrderId === undefined || o.sellerOrderId === query.sellerOrderId),
            ),
          ),
        );
      },
    } as unknown as OrderingFacade;
  }
}

/** Catalog's offer to product map. */
export class FakeOffers {
  readonly offers = new Map<Id<'Offer'>, { productId: Id<'Product'>; sellerId: Id<'Seller'> }>();

  facade(): CatalogFacade {
    return {
      offerSellUnits: (_context: CallContext, offerIds: readonly Id<'Offer'>[]) => {
        const map = new Map<Id<'Offer'>, unknown>();
        for (const id of offerIds) {
          const found = this.offers.get(id);
          if (found !== undefined) {
            map.set(id, { ...found, status: 'published', listed: true, sellUnits: [] });
          }
        }
        return Promise.resolve(ok(map));
      },
    } as unknown as CatalogFacade;
  }
}

export class FakeNames implements ReviewerNames {
  readonly names = new Map<Id<'Account'>, string>();
  readonly asked: Id<'Account'>[][] = [];
  failing = false;
  shortNames(_context: CallContext, accountIds: readonly Id<'Account'>[]) {
    this.asked.push([...accountIds]);
    if (this.failing) return Promise.reject(new Error('names unavailable'));
    return Promise.resolve(
      new Map(
        accountIds.flatMap((id) =>
          this.names.has(id) ? [[id, this.names.get(id)!] as const] : [],
        ),
      ),
    );
  }
}

export class FakeAffinity implements SellerAffinity {
  readonly tied = new Set<string>();
  isTiedToSeller(_context: CallContext, accountId: Id<'Account'>, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.tied.has(`${accountId}:${sellerId}`));
  }
}

/** The overlap facts per seller order (mock data); nothing registered means "cannot say". */
export class FakeOverlap implements SellerOverlapSource {
  readonly bySellerOrder = new Map<string, OverlapAnswers>();
  failing = false;
  answersFor(
    _context: CallContext,
    request: { readonly sellerOrderId: Id<'SellerOrder'> },
  ): Promise<OverlapAnswers | null> {
    if (this.failing) return Promise.reject(new Error('overlap source down'));
    return Promise.resolve(this.bySellerOrder.get(request.sellerOrderId) ?? null);
  }
}

/**
 * identity's admin step-up in memory: `proofs` fresh proofs wait; each `consume` spends one. With
 * none, the action answers `second-factor.required`, as identity does.
 */
export class FakeStepUp implements StepUpProofConsumer {
  proofs = Number.POSITIVE_INFINITY;
  readonly spent: string[] = [];
  consume(_context: CallContext, actionKey: string) {
    if (this.proofs <= 0) {
      return Promise.resolve(err({ code: 'second-factor.required', actionKey } as const));
    }
    this.proofs -= 1;
    this.spent.push(actionKey);
    return Promise.resolve(
      ok({
        sessionId: '0198a000-0000-7000-8000-0000000000aa' as Id<'Session'>,
        verifiedAt: Temporal.Instant.from('2026-11-01T00:00:00Z'),
      }),
    );
  }
}

/**
 * The photo rows of reviews in memory (reviews v2 phase 6), joined to {@link MemoryReviews} for the
 * review's status, author, product and public id, like the table's foreign key.
 */
export class MemoryReviewPhotos implements ReviewPhotoRepository {
  readonly rows = new Map<string, ReviewPhotoRecord & { deletingAt: Temporal.Instant | null }>();

  constructor(private readonly reviews: MemoryReviews) {
    reviews.photos = this;
  }

  hasActive(reviewId: string): boolean {
    return [...this.rows.values()].some((p) => p.reviewId === reviewId && p.status === 'active');
  }

  insert(_m: MarketContext, photo: NewReviewPhoto): Promise<ReviewPhotoRecord> {
    const row = { ...photo, publicId: randomUUID(), status: 'active' as const, deletingAt: null };
    this.rows.set(photo.id, row);
    return Promise.resolve(row);
  }

  listActiveForReviews(_m: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    const byReview = new Map<Id<'ProductReview'>, ReviewPhotoRecord[]>();
    const rows = [...this.rows.values()]
      .filter((p) => p.status === 'active' && reviewIds.includes(p.reviewId))
      .sort((a, b) => a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds);
    for (const row of rows)
      byReview.set(row.reviewId, [...(byReview.get(row.reviewId) ?? []), row]);
    return Promise.resolve(byReview);
  }

  findActiveByPublicId(_m: MarketContext, publicId: string): Promise<ReviewPhotoLookup | null> {
    const photo = [...this.rows.values()].find((p) => p.publicId === publicId);
    const review =
      photo === undefined ? undefined : this.reviews.productReviews.get(photo.reviewId);
    if (photo === undefined || photo.status !== 'active' || review === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      photo,
      reviewStatus: review.status,
      reviewAccountId: review.accountId,
      productId: review.productId,
    });
  }

  markDeleting(
    _m: MarketContext,
    target:
      | { readonly photoId: Id<'ReviewPhoto'> }
      | { readonly reviewId: Id<'ProductReview'> }
      | { readonly accountId: Id<'Account'> },
    at: Temporal.Instant,
  ): Promise<number> {
    let moved = 0;
    for (const [id, row] of this.rows) {
      const review = this.reviews.productReviews.get(row.reviewId);
      const hit =
        'photoId' in target
          ? row.id === target.photoId
          : 'reviewId' in target
            ? row.reviewId === target.reviewId
            : review?.accountId === target.accountId;
      if (hit && row.status === 'active') {
        this.rows.set(id, { ...row, status: 'deleting', deletingAt: at });
        moved += 1;
      }
    }
    return Promise.resolve(moved);
  }

  private shownOf(productId: Id<'Product'>) {
    return [...this.rows.values()].filter((p) => {
      const review = this.reviews.productReviews.get(p.reviewId);
      return (
        p.status === 'active' && review?.productId === productId && review.status === 'published'
      );
    });
  }

  countPublishedReviewsWithPhotos(_m: MarketContext, productId: Id<'Product'>) {
    return Promise.resolve(new Set(this.shownOf(productId).map((p) => p.reviewId)).size);
  }

  listStrip(
    _m: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly StripPhotoRecord[]> {
    return Promise.resolve(
      this.shownOf(productId)
        .sort((a, b) => b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds)
        .slice(0, limit)
        .map((p) => ({
          publicId: p.publicId,
          reviewPublicId: this.reviews.publicIdOf(p.reviewId),
          width: p.width,
          height: p.height,
        })),
    );
  }

  listLeaving(_m: MarketContext, limit: number): Promise<readonly LeavingPhoto[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((p) => p.status === 'deleting')
        .slice(0, limit)
        .map((p) => ({ id: p.id, keys: [p.largeKey, p.thumbKey] })),
    );
  }

  deleteLeaving(_m: MarketContext, photoIds: readonly Id<'ReviewPhoto'>[]): Promise<number> {
    let deleted = 0;
    for (const id of photoIds) {
      if (this.rows.get(id)?.status === 'deleting') {
        this.rows.delete(id);
        deleted += 1;
      }
    }
    return Promise.resolve(deleted);
  }
}

/**
 * The photo files in memory: `prepare` answers a fixed refusal when one is set, else two small
 * renditions; `failRemove` makes removing a key fail (the sweep keeps that row).
 */
export class MemoryReviewPhotoFiles implements ReviewPhotoFiles {
  readonly files = new Map<string, Buffer>();
  refusal: ReviewPhotoRefusalCode | null = null;
  failPut = false;
  readonly failRemove = new Set<string>();
  prepared = 0;

  prepare(bytes: Buffer) {
    this.prepared += 1;
    if (this.refusal !== null) {
      return Promise.resolve(err({ code: this.refusal }));
    }
    const renditions: PreparedReviewPhotoRendition[] = [
      { size: 'large', bytes: Buffer.concat([Buffer.from('L:'), bytes]), width: 1280, height: 960 },
      { size: 'thumb', bytes: Buffer.from('T'), width: 320, height: 320 },
    ];
    return Promise.resolve(ok(renditions));
  }
  put(key: string, bytes: Buffer): Promise<void> {
    if (this.failPut) return Promise.reject(new Error('store down'));
    this.files.set(key, bytes);
    return Promise.resolve();
  }
  read(key: string): Promise<Buffer | null> {
    return Promise.resolve(this.files.get(key) ?? null);
  }
  remove(key: string): Promise<void> {
    if (this.failRemove.has(key)) return Promise.reject(new Error('store down'));
    this.files.delete(key);
    return Promise.resolve();
  }
}

/** The shops' saved reply texts in memory (reviews v2 phase 7). */
export class MemoryReplyTemplates implements ReplyTemplateRepository {
  readonly rows = new Map<string, ReplyTemplateRecord>();

  list(_m: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.sellerId === sellerId)
        .sort((a, b) => a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds),
    );
  }
  count(_m: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve([...this.rows.values()].filter((r) => r.sellerId === sellerId).length);
  }
  insert(_m: MarketContext, record: ReplyTemplateRecord) {
    this.rows.set(record.id, record);
    return Promise.resolve();
  }
  update(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'ReplyTemplate'>,
    change: { readonly name: string; readonly body: string; readonly updatedAt: Temporal.Instant },
  ) {
    const found = this.rows.get(id);
    if (found === undefined || found.sellerId !== sellerId) return Promise.resolve(null);
    const next = { ...found, ...change };
    this.rows.set(id, next);
    return Promise.resolve(next);
  }
  remove(_m: MarketContext, sellerId: Id<'Seller'>, id: Id<'ReplyTemplate'>) {
    const found = this.rows.get(id);
    if (found === undefined || found.sellerId !== sellerId) return Promise.resolve(false);
    this.rows.delete(id);
    return Promise.resolve(true);
  }
}
