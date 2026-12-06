import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ReviewStatus } from '../domain/rules';
import type { ReviewPhotoStatus } from '../domain/review-photos';
import type {
  LeavingPhoto,
  NewReviewPhoto,
  ReviewPhotoLookup,
  ReviewPhotoRecord,
  ReviewPhotoRepository,
  StripPhotoRecord,
} from '../application/ports/review-photo.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface PhotoRow {
  readonly id: string;
  readonly publicId: string;
  readonly reviewId: string;
  readonly status: string;
  readonly width: number;
  readonly height: number;
  readonly largeKey: string;
  readonly thumbKey: string;
  readonly largeBytes: number;
  readonly createdAt: Date;
}

const toPhoto = (row: PhotoRow): ReviewPhotoRecord => ({
  id: row.id as Id<'ReviewPhoto'>,
  publicId: row.publicId,
  reviewId: row.reviewId as Id<'ProductReview'>,
  status: row.status as ReviewPhotoStatus,
  width: row.width,
  height: row.height,
  largeKey: row.largeKey,
  thumbKey: row.thumbKey,
  largeBytes: row.largeBytes,
  createdAt: fromDate(row.createdAt),
});

const PHOTO_COLUMNS = {
  id: true,
  publicId: true,
  reviewId: true,
  status: true,
  width: true,
  height: true,
  largeKey: true,
  thumbKey: true,
  largeBytes: true,
  createdAt: true,
} as const;

/** {@link ReviewPhotoRepository} on `reviews.review_photos`, in the unit's transaction. */
export class PrismaReviewPhotoRepository implements ReviewPhotoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, photo: NewReviewPhoto): Promise<ReviewPhotoRecord> {
    const row = await this.prisma.tx(market).reviewsReviewPhoto.create({
      data: {
        id: photo.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        reviewId: photo.reviewId,
        status: 'active',
        width: photo.width,
        height: photo.height,
        largeKey: photo.largeKey,
        thumbKey: photo.thumbKey,
        largeBytes: photo.largeBytes,
        createdAt: toDate(photo.createdAt),
      },
      select: PHOTO_COLUMNS,
    });
    return toPhoto(row);
  }

  async listActiveForReviews(market: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    const byReview = new Map<Id<'ProductReview'>, ReviewPhotoRecord[]>();
    if (reviewIds.length === 0) return byReview;
    const rows = await this.prisma.tx(market).reviewsReviewPhoto.findMany({
      where: { marketId: market.marketId, reviewId: { in: [...reviewIds] }, status: 'active' },
      orderBy: [{ reviewId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: PHOTO_COLUMNS,
    });
    for (const row of rows) {
      const photo = toPhoto(row);
      const list = byReview.get(photo.reviewId) ?? [];
      list.push(photo);
      byReview.set(photo.reviewId, list);
    }
    return byReview;
  }

  async findActiveByPublicId(
    market: MarketContext,
    publicId: string,
  ): Promise<ReviewPhotoLookup | null> {
    const row = await this.prisma.tx(market).reviewsReviewPhoto.findFirst({
      where: { marketId: market.marketId, publicId, status: 'active' },
      select: {
        ...PHOTO_COLUMNS,
        review: { select: { status: true, accountId: true, productId: true } },
      },
    });
    if (row === null || row.status !== 'active') return null;
    return {
      photo: toPhoto(row),
      reviewStatus: row.review.status as ReviewStatus,
      reviewAccountId: row.review.accountId as Id<'Account'> | null,
      productId: row.review.productId as Id<'Product'>,
    };
  }

  async markDeleting(
    market: MarketContext,
    target:
      | { readonly photoId: Id<'ReviewPhoto'> }
      | { readonly reviewId: Id<'ProductReview'> }
      | { readonly accountId: Id<'Account'> },
    at: Temporal.Instant,
  ): Promise<number> {
    let which: Record<string, unknown>;
    if ('photoId' in target) which = { id: target.photoId };
    else if ('reviewId' in target) which = { reviewId: target.reviewId };
    else {
      // Two plain queries (no relation filter, whose subplan would drop market_id): the account's
      // review ids through the reviews' (market, account, created) index, then their photos.
      const reviews = await this.prisma.tx(market).reviewsProductReview.findMany({
        where: { marketId: market.marketId, accountId: target.accountId },
        select: { id: true },
      });
      if (reviews.length === 0) return 0;
      which = { reviewId: { in: reviews.map((review) => review.id) } };
    }
    const moved = await this.prisma.tx(market).reviewsReviewPhoto.updateMany({
      where: { marketId: market.marketId, status: 'active', ...which },
      data: { status: 'deleting', deletingAt: toDate(at) },
    });
    return moved.count;
  }

  async countPublishedReviewsWithPhotos(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<number> {
    return this.prisma.tx(market).reviewsProductReview.count({
      where: {
        marketId: market.marketId,
        productId,
        status: 'published',
        photos: { some: { status: 'active' } },
      },
    });
  }

  async listStrip(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly StripPhotoRecord[]> {
    const rows = await this.prisma.tx(market).reviewsReviewPhoto.findMany({
      where: {
        marketId: market.marketId,
        status: 'active',
        review: { productId, status: 'published' },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { publicId: true, width: true, height: true, review: { select: { publicId: true } } },
    });
    return rows.map((row) => ({
      publicId: row.publicId,
      reviewPublicId: row.review.publicId,
      width: row.width,
      height: row.height,
    }));
  }

  async listLeaving(market: MarketContext, limit: number): Promise<readonly LeavingPhoto[]> {
    const rows = await this.prisma.tx(market).reviewsReviewPhoto.findMany({
      where: { marketId: market.marketId, status: 'deleting' },
      orderBy: [{ deletingAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, largeKey: true, thumbKey: true },
    });
    return rows.map((row) => ({
      id: row.id as Id<'ReviewPhoto'>,
      keys: [row.largeKey, row.thumbKey],
    }));
  }

  async deleteLeaving(
    market: MarketContext,
    photoIds: readonly Id<'ReviewPhoto'>[],
  ): Promise<number> {
    if (photoIds.length === 0) return 0;
    const deleted = await this.prisma.tx(market).reviewsReviewPhoto.deleteMany({
      where: { marketId: market.marketId, status: 'deleting', id: { in: [...photoIds] } },
    });
    return deleted.count;
  }
}
