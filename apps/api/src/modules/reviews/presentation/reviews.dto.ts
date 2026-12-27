import { BUYER_REPORT_REASONS } from '../domain/buyer-report';
import { QUICK_TAGS } from '../domain/quick-tags';
import type { ModerationListPage } from '../application/use-cases/query-moderation-reviews.use-case';
import { ApiProperty } from '@nestjs/swagger';
import { REVIEW_STATUSES, SELLER_RATING_REASONS } from '../domain/rules';
import type { CardRating } from '../application/use-cases/view-card-ratings.use-case';
import type { HelpfulVoteView } from '../application/use-cases/cast-helpful-vote.use-case';
import { MODERATOR_ACTIONS, QUEUE_TABS } from '../domain/moderation';
import type {
  ModerationQueuePage,
  ModerationReviewView,
} from '../application/use-cases/list-moderation-queue.use-case';
import type { ModerationDetailView } from '../application/use-cases/view-moderation-review.use-case';
import type { ProductRatingSummary, SellerRatingSummary } from '../contracts';
import type { MyReviewsView } from '../application/use-cases/list-my-reviews.use-case';
import type { ProductReviewsPage } from '../application/use-cases/list-product-reviews.use-case';
import type { ToReviewView } from '../application/use-cases/list-to-review.use-case';
import type { SubmittedReview } from '../application/use-cases/submit-product-review.use-case';
import type {
  OwnReviewView,
  PublicReviewView,
  ReviewPhotoView,
} from '../application/use-cases/edit-product-review.use-case';
import type { OwnSellerRatingView } from '../application/use-cases/rate-seller-order.use-case';

// Bodies of the reviews routes. Ids, codes, counts and the author's own text; instants are ISO
// strings. A review's text appears only in the author's own answers and in published reviews.

/** A photo of a review (reviews v2 phase 6): its random id; the photo routes serve its renditions. */
export class ReviewPhotoBody {
  @ApiProperty({ format: 'uuid', description: 'The public id of the photo.' }) id!: string;
  @ApiProperty({ description: 'Width of the large rendition, in pixels.' }) width!: number;
  @ApiProperty({ description: 'Height of the large rendition, in pixels.' }) height!: number;
}

const photoBodies = (photos: readonly ReviewPhotoView[]): ReviewPhotoBody[] =>
  photos.map((photo) => ({ id: photo.id, width: photo.width, height: photo.height }));

export class OwnReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid', description: 'The offer of the latest purchase.' })
  offerId!: string;
  @ApiProperty({ format: 'uuid', description: 'The seller of the latest purchase.' })
  sellerId!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty() locale!: string;
  @ApiProperty() anonymous!: boolean;
  @ApiProperty({
    enum: [...REVIEW_STATUSES],
    description: '`held` waits for a human; the reason is not shown.',
  })
  status!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) editedAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) publishedAt!: string | null;
  @ApiProperty({ format: 'date-time' }) lastPurchaseAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'After this instant the review can no longer be edited.',
  })
  editableUntil!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Why a moderator hid or removed the review (a code of the closed list; the web words it), or null.',
  })
  hiddenReason!: string | null;
  @ApiProperty({ enum: [...QUICK_TAGS], isArray: true, description: 'Quick tags, as stored.' })
  tags!: string[];
  @ApiProperty({
    type: [ReviewPhotoBody],
    description:
      'The photos, oldest first; served to the author by GET reviews/me/photos/:id/:size.',
  })
  photos!: ReviewPhotoBody[];
}

export class SubmittedReviewBody {
  @ApiProperty({ enum: ['created', 'resubmitted', 'purchase-recorded'] }) outcome!: string;
  @ApiProperty({ type: OwnReviewBody }) review!: OwnReviewBody;
}

export class OwnSellerRatingBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) satisfaction!: number;
  @ApiProperty({ nullable: true, type: Boolean, description: 'Null: the question was not asked.' })
  asDescribed!: boolean | null;
  @ApiProperty({ nullable: true, type: Boolean, description: 'Null: the question was not asked.' })
  arrivedOk!: boolean | null;
  @ApiProperty({ enum: [...SELLER_RATING_REASONS], nullable: true, type: String })
  reasonCode!: string | null;
  @ApiProperty({ enum: ['published', 'hidden', 'removed'] }) status!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class ToReviewProductBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'date-time' }) deliveredAt!: string;
  @ApiProperty({ format: 'date-time' }) windowEndsAt!: string;
}

class ToReviewSellerOrderBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'date-time' }) deliveredAt!: string;
  @ApiProperty({ format: 'date-time' }) windowEndsAt!: string;
}

class QuickTagsBody {
  @ApiProperty({ enum: [...QUICK_TAGS], isArray: true }) offered!: string[];
  @ApiProperty({ description: 'The most tags one review may carry.' }) max!: number;
}

class TagCountBody {
  @ApiProperty({ enum: [...QUICK_TAGS] }) tag!: string;
  @ApiProperty({ description: 'Published reviews carrying the tag.' }) count!: number;
}

class PhotoUploadsBody {
  @ApiProperty({ description: 'The most photos one review may carry; 0: photos are off.' })
  max!: number;
}

export class ToReviewBody {
  @ApiProperty({
    type: [ToReviewProductBody],
    description: 'Delivered, inside the window, not reviewed yet.',
  })
  products!: ToReviewProductBody[];
  @ApiProperty({
    type: [ToReviewSellerOrderBody],
    description: 'Delivered, inside the window, not rated yet.',
  })
  sellerOrders!: ToReviewSellerOrderBody[];
  @ApiProperty({
    type: QuickTagsBody,
    description: 'The quick tags the review form offers; `offered` is empty while they are off.',
  })
  quickTags!: QuickTagsBody;
  @ApiProperty({
    type: PhotoUploadsBody,
    description: 'The most photos the review form takes per review; 0 while photos are off.',
  })
  photos!: PhotoUploadsBody;
}

export class MyReviewsBody {
  @ApiProperty({ type: [OwnReviewBody] }) reviews!: OwnReviewBody[];
  @ApiProperty({ type: [OwnSellerRatingBody] }) sellerRatings!: OwnSellerRatingBody[];
}

class AuthorBody {
  @ApiProperty({
    enum: ['named', 'verified-buyer', 'former-customer'],
    description: '`named` carries the short name read now; the others carry none.',
  })
  kind!: string;
  @ApiProperty({ required: false, type: String }) name?: string;
}

class BoughtFromBody {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
}

class PublicReplyBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ format: 'date', description: 'The day only (UTC).' }) repliedOn!: string;
  @ApiProperty({ format: 'date', nullable: true, type: String }) editedOn!: string | null;
}

export class PublicReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty() locale!: string;
  @ApiProperty({ type: AuthorBody }) author!: AuthorBody;
  @ApiProperty({ type: BoughtFromBody }) boughtFrom!: BoughtFromBody;
  @ApiProperty({ format: 'date', description: 'The day only (UTC).' }) publishedOn!: string;
  @ApiProperty({ format: 'date', nullable: true, type: String }) editedOn!: string | null;
  @ApiProperty({ description: 'How many buyers marked the review helpful.' })
  helpfulCount!: number;
  @ApiProperty({
    type: PublicReplyBody,
    nullable: true,
    description: "The shop's one public reply, or null.",
  })
  reply!: PublicReplyBody | null;
  @ApiProperty({
    enum: [...QUICK_TAGS],
    isArray: true,
    description: 'Quick tags the buyer tapped that the Market still offers.',
  })
  tags!: string[];
  @ApiProperty({
    type: [ReviewPhotoBody],
    description:
      'The photos, oldest first (none while photos are off); served by GET ' +
      'reviews/public-photos/:market/:id/:size.',
  })
  photos!: ReviewPhotoBody[];
}

export class BuyerReportRequest {
  @ApiProperty({
    enum: [...BUYER_REPORT_REASONS],
    description: 'One of the reasons the Market offers today (a reason switched off is refused).',
  })
  reasonCode!: string;
}

export class BuyerReportedBody {
  @ApiProperty({ enum: [true] }) reported!: true;
}

export class HelpfulVoteBody {
  @ApiProperty() reviewId!: string;
  @ApiProperty() helpfulCount!: number;
  @ApiProperty({ description: 'Whether the caller has a vote on the review now.' })
  voted!: boolean;
}

export class ProductReviewsBody {
  @ApiProperty({ type: [PublicReviewBody], description: 'Published reviews, newest first.' })
  reviews!: PublicReviewBody[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

class StripPhotoBody extends ReviewPhotoBody {
  @ApiProperty({ format: 'uuid', description: 'The public id of the review the photo belongs to.' })
  reviewId!: string;
}

class ProductPhotosBody {
  @ApiProperty({
    description: 'How many photos the review form takes per review; 0: no photo can be added.',
  })
  uploads!: number;
  @ApiProperty({ description: 'Published reviews with a photo (the "With photos" filter).' })
  reviewsWithPhotos!: number;
  @ApiProperty({
    type: [StripPhotoBody],
    description: 'The newest photos of published reviews (at most 12); empty while photos are off.',
  })
  strip!: StripPhotoBody[];
}

export class ProductSummaryBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Hundredths of a star; 433 is 4.33.' })
  averageTimes100!: number | null;
  @ApiProperty({ type: [Number], description: 'Reviews of 1, 2, 3, 4 and 5 stars.' })
  histogram!: number[];
  @ApiProperty({ description: 'True from the first review.' }) shown!: boolean;
  @ApiProperty({
    enum: [...BUYER_REPORT_REASONS],
    isArray: true,
    description: 'The reasons a signed-in buyer may report a review for; empty: no Report button.',
  })
  reportReasons!: string[];
  @ApiProperty({
    type: [TagCountBody],
    description: 'Offered quick tags with at least one published review, in the list order.',
  })
  tagCounts!: TagCountBody[];
  @ApiProperty({
    enum: [...QUICK_TAGS],
    isArray: true,
    description: 'The quick tags the Market offers (the list filter takes one); empty: off.',
  })
  quickTags!: string[];
  @ApiProperty({ type: ProductPhotosBody }) photos!: ProductPhotosBody;
}

export class SellerSummaryBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ description: 'Rated seller orders.' }) count!: number;
  @ApiProperty({ description: "The Market's minimum before the summary is meant to be shown." })
  minimumCount!: number;
  @ApiProperty() meetsMinimum!: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Null until the seller has the Market minimum of rated seller orders.',
  })
  averageTimes100!: number | null;
  @ApiProperty({ nullable: true, type: [Number], description: 'Null below the minimum.' })
  histogram!: number[] | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Basis points; null below the minimum.',
  })
  satisfiedBps!: number | null;
  @ApiProperty({ nullable: true, type: Number }) asDescribedBps!: number | null;
  @ApiProperty({ nullable: true, type: Number }) arrivedOkBps!: number | null;
}

export class SubmitReviewRequest {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ required: false, description: "At most the Market's title limit." })
  title?: string;
  @ApiProperty({ required: false, description: "At most the Market's body limit." })
  body?: string;
  @ApiProperty({ required: false, description: 'Show as "Verified buyer" with no name.' })
  anonymous?: boolean;
  @ApiProperty({
    required: false,
    description: "One of the Market's locales; default the Market's.",
  })
  locale?: string;
  @ApiProperty({
    required: false,
    enum: [...QUICK_TAGS],
    isArray: true,
    description: "Quick tags the Market offers, each once, at most the Market's number.",
  })
  tags?: string[];
}

export class EditReviewRequest {
  @ApiProperty({ required: false, minimum: 1, maximum: 5 }) rating?: number;
  @ApiProperty({ required: false, nullable: true, type: String }) title?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String }) body?: string | null;
  @ApiProperty({ required: false }) anonymous?: boolean;
  @ApiProperty({
    required: false,
    enum: [...QUICK_TAGS],
    isArray: true,
    description: 'Replaces the quick tags; [] clears them.',
  })
  tags?: string[];
}

export class DeletedReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['deleted-by-author'] }) status!: string;
}

export class RateSellerOrderRequest {
  @ApiProperty({ minimum: 1, maximum: 5 }) satisfaction!: number;
  @ApiProperty({
    required: false,
    description: 'Required while the Market asks "Matched description"; ignored when it does not.',
  })
  asDescribed?: boolean;
  @ApiProperty({
    required: false,
    description: 'Required while the Market asks "Arrived OK"; ignored when it does not.',
  })
  arrivedOk?: boolean;
  @ApiProperty({
    required: false,
    enum: [...SELLER_RATING_REASONS],
    description:
      'Only when arrivedOk is false, and one of the reasons the Market offers (else 400 value).',
  })
  reasonCode?: string;
}

const iso = (instant: { toString(): string }): string => instant.toString();
const isoOrNull = (instant: { toString(): string } | null): string | null =>
  instant === null ? null : instant.toString();

export const ownReviewBody = (view: OwnReviewView): OwnReviewBody => ({
  id: view.id,
  productId: view.productId,
  offerId: view.offerId,
  sellerId: view.sellerId,
  rating: view.rating,
  title: view.title,
  body: view.body,
  locale: view.locale,
  anonymous: view.anonymous,
  status: view.status,
  createdAt: iso(view.createdAt),
  editedAt: isoOrNull(view.editedAt),
  publishedAt: isoOrNull(view.publishedAt),
  lastPurchaseAt: iso(view.lastPurchaseAt),
  editableUntil: iso(view.editableUntil),
  hiddenReason: view.hiddenReason,
  tags: [...view.tags],
  photos: photoBodies(view.photos),
});

export const submittedReviewBody = (view: SubmittedReview): SubmittedReviewBody => ({
  outcome: view.outcome,
  review: ownReviewBody(view.review),
});

export const ownSellerRatingBody = (view: OwnSellerRatingView): OwnSellerRatingBody => ({
  id: view.id,
  sellerOrderId: view.sellerOrderId,
  sellerId: view.sellerId,
  satisfaction: view.satisfaction,
  asDescribed: view.asDescribed,
  arrivedOk: view.arrivedOk,
  reasonCode: view.reasonCode,
  status: view.status,
  createdAt: iso(view.createdAt),
});

export const toReviewBody = (view: ToReviewView): ToReviewBody => ({
  products: view.products.map((item) => ({
    productId: item.productId,
    offerId: item.offerId,
    sellerId: item.sellerId,
    sellerOrderId: item.sellerOrderId,
    deliveredAt: iso(item.deliveredAt),
    windowEndsAt: iso(item.windowEndsAt),
  })),
  sellerOrders: view.sellerOrders.map((item) => ({
    sellerOrderId: item.sellerOrderId,
    sellerId: item.sellerId,
    deliveredAt: iso(item.deliveredAt),
    windowEndsAt: iso(item.windowEndsAt),
  })),
  quickTags: { offered: [...view.quickTags.offered], max: view.quickTags.max },
  photos: { max: view.photos.max },
});

export const myReviewsBody = (view: MyReviewsView): MyReviewsBody => ({
  reviews: view.reviews.map(ownReviewBody),
  sellerRatings: view.sellerRatings.map(ownSellerRatingBody),
});

export const publicReviewBody = (view: PublicReviewView): PublicReviewBody => ({
  id: view.id,
  rating: view.rating,
  title: view.title,
  body: view.body,
  locale: view.locale,
  author:
    view.author.kind === 'named'
      ? { kind: 'named', name: view.author.name }
      : { kind: view.author.kind },
  boughtFrom: { offerId: view.boughtFrom.offerId, sellerId: view.boughtFrom.sellerId },
  publishedOn: view.publishedOn,
  editedOn: view.editedOn,
  helpfulCount: view.helpfulCount,
  reply: view.reply,
  tags: [...view.tags],
  photos: photoBodies(view.photos),
});

export const helpfulVoteBody = (view: HelpfulVoteView): HelpfulVoteBody => ({
  reviewId: view.reviewId,
  helpfulCount: view.helpfulCount,
  voted: view.voted,
});

export const productReviewsBody = (page: ProductReviewsPage): ProductReviewsBody => ({
  reviews: page.reviews.map(publicReviewBody),
  nextCursor: page.nextCursor,
});

export const productSummaryBody = (summary: ProductRatingSummary): ProductSummaryBody => ({
  productId: summary.productId,
  count: summary.count,
  averageTimes100: summary.averageTimes100,
  histogram: [...summary.histogram],
  shown: summary.shown,
  reportReasons: [...summary.reportReasons],
  tagCounts: summary.tagCounts.map((row) => ({ tag: row.tag, count: row.count })),
  quickTags: [...summary.quickTags],
  photos: {
    uploads: summary.photos.uploads,
    reviewsWithPhotos: summary.photos.reviewsWithPhotos,
    strip: summary.photos.strip.map((photo) => ({ ...photo })),
  },
});

export const sellerSummaryBody = (summary: SellerRatingSummary): SellerSummaryBody => ({
  ...summary,
  histogram: summary.histogram === null ? null : [...summary.histogram],
});

// ---- the moderator queue (package 2) ----------------------------------------------------------

export class ModerationReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty() locale!: string;
  @ApiProperty({ enum: [...REVIEW_STATUSES] }) status!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) editedAt!: string | null;
  @ApiProperty({ minimum: 0 }) openReports!: number;
  @ApiProperty({ type: [String], description: 'Automatic-check and abuse signal codes.' })
  signalCodes!: string[];
  @ApiProperty({
    type: [String],
    description:
      'The English names of the blocked word categories that held the review (with signal profanity).',
  })
  blockedWordCategories!: string[];
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description:
      'Hidden because the shop disputes an illness it describes: a moderator checks it by then.',
  })
  checkDueAt!: string | null;
}

export class ModerationReportReasonBody {
  @ApiProperty() reasonCode!: string;
  @ApiProperty({ minimum: 1 }) count!: number;
}

export class ModerationHistoryBody {
  @ApiProperty() action!: string;
  @ApiProperty() reasonCode!: string;
  @ApiProperty({ enum: [...REVIEW_STATUSES], nullable: true, type: String })
  fromStatus!: string | null;
  @ApiProperty({ enum: [...REVIEW_STATUSES] }) toStatus!: string;
  @ApiProperty({ description: 'True for a moderator; the moderator is not named.' })
  byModerator!: boolean;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class ModerationDetailBody extends ModerationReviewBody {
  @ApiProperty({ type: [ModerationReportReasonBody] }) reportReasons!: ModerationReportReasonBody[];
  @ApiProperty({
    type: [ReviewPhotoBody],
    description:
      'The photos, oldest first; served by GET reviews/admin/moderation/photos/:id/:size.',
  })
  photos!: ReviewPhotoBody[];
  @ApiProperty({ type: [ModerationHistoryBody] }) history!: ModerationHistoryBody[];
  @ApiProperty({ enum: [...MODERATOR_ACTIONS], isArray: true })
  allowedActions!: string[];
}

export class ModerationCountsBody {
  @ApiProperty() held!: number;
  @ApiProperty() reported!: number;
  @ApiProperty() actioned!: number;
}

export class ModerationQueueBody {
  @ApiProperty({ enum: [...QUEUE_TABS] }) tab!: string;
  @ApiProperty({ type: [ModerationReviewBody] }) items!: ModerationReviewBody[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
  @ApiProperty({ type: ModerationCountsBody }) counts!: ModerationCountsBody;
}

export class ModerateRequest {
  @ApiProperty({ description: 'A reason code of the action (a closed list; never free text).' })
  reasonCode!: string;
}

export const moderationReviewBody = (view: ModerationReviewView): ModerationReviewBody => ({
  id: view.id,
  productId: view.productId,
  offerId: view.offerId,
  sellerId: view.sellerId,
  rating: view.rating,
  title: view.title,
  body: view.body,
  locale: view.locale,
  status: view.status,
  createdAt: iso(view.createdAt),
  editedAt: isoOrNull(view.editedAt),
  openReports: view.openReports,
  signalCodes: [...view.signalCodes],
  blockedWordCategories: [...view.blockedWordCategories],
  checkDueAt: isoOrNull(view.checkDueAt),
});

export const moderationQueueBody = (page: ModerationQueuePage): ModerationQueueBody => ({
  tab: page.tab,
  items: page.items.map(moderationReviewBody),
  nextCursor: page.nextCursor,
  counts: { ...page.counts },
});

export const moderationDetailBody = (view: ModerationDetailView): ModerationDetailBody => ({
  ...moderationReviewBody(view),
  reportReasons: view.reportReasons.map((r) => ({ reasonCode: r.reasonCode, count: r.count })),
  photos: photoBodies(view.photos),
  history: view.history.map((h) => ({
    action: h.action,
    reasonCode: h.reasonCode,
    fromStatus: h.fromStatus,
    toStatus: h.toStatus,
    byModerator: h.byModerator,
    at: iso(h.at),
  })),
  allowedActions: [...view.allowedActions],
});

export class ModerationRowBody extends ModerationReviewBody {
  @ApiProperty({
    enum: ['open', 'publish', 'hide', 'restore', 'dismiss-reports', 'remove'],
    isArray: true,
  })
  actions!: string[];
}

export class ModerationViewCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() held!: number;
  @ApiProperty() reported!: number;
  @ApiProperty() actioned!: number;
}

export class ModerationListBody {
  @ApiProperty({ type: [ModerationRowBody] }) items!: ModerationRowBody[];
  @ApiProperty({ type: ModerationViewCountsBody }) counts!: ModerationViewCountsBody;
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export const moderationListBody = (page: ModerationListPage): ModerationListBody => ({
  items: page.items.map((row) => ({ ...moderationReviewBody(row), actions: [...row.actions] })),
  counts: { ...page.counts },
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

class CardRatingBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Hundredths of a star (433 is 4.33).' }) averageTimes100!: number;
}

export class CardRatingsBody {
  @ApiProperty({ type: [CardRatingBody] }) ratings!: CardRatingBody[];
}

export const cardRatingsBody = (ratings: readonly CardRating[]): CardRatingsBody => ({
  ratings: ratings.map((r) => ({
    productId: r.productId,
    count: r.count,
    averageTimes100: r.averageTimes100,
  })),
});
