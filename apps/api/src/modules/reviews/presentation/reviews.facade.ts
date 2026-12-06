import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CountSellerReviews } from '../application/use-cases/count-seller-reviews.use-case';
import type { CountMarketReviews } from '../application/use-cases/count-market-reviews.use-case';
import type { DetachAuthor } from '../application/use-cases/detach-author.use-case';
import type { ListProductRatingTotals } from '../application/use-cases/list-product-rating-totals.use-case';
import type { ViewProductSummary } from '../application/use-cases/view-product-summary.use-case';
import type { ViewSellerSummary } from '../application/use-cases/view-seller-summary.use-case';
import type { ViewSellerOrderReviewState } from '../application/use-cases/view-seller-order-review-state.use-case';
import type { ListRecentlyHelpfulReviews } from '../application/use-cases/list-recently-helpful.use-case';
import type { ReviewsFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class ReviewsFacadeImplementation implements ReviewsFacade {
  constructor(
    private readonly productSummaryQuery: ViewProductSummary,
    private readonly sellerSummaryQuery: ViewSellerSummary,
    private readonly detach: DetachAuthor,
    private readonly ratingTotals: ListProductRatingTotals,
    private readonly countReviews: CountSellerReviews,
    private readonly countMarket: CountMarketReviews,
    private readonly reviewState: ViewSellerOrderReviewState,
    private readonly recentlyHelpful: ListRecentlyHelpfulReviews,
  ) {}

  recentlyHelpfulReviews(
    context: CallContext,
    request: {
      readonly since: Temporal.Instant;
      readonly after?: Id<'ProductReview'> | null;
      readonly limit?: number;
    },
  ) {
    return this.recentlyHelpful.execute(context, {
      since: request.since.toString(),
      after: request.after ?? null,
      ...(request.limit === undefined ? {} : { limit: request.limit }),
    });
  }

  sellerOrderReviewState(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly deliveredAt: Temporal.Instant;
    },
  ) {
    return this.reviewState.execute(context, {
      accountId: request.accountId,
      sellerOrderId: request.sellerOrderId,
      deliveredAt: request.deliveredAt.toString(),
    });
  }

  productSummary(context: CallContext, productId: Id<'Product'>) {
    return this.productSummaryQuery.execute(context, { productId });
  }

  sellerSummary(context: CallContext, sellerId: Id<'Seller'>) {
    return this.sellerSummaryQuery.execute(context, { sellerId });
  }

  productRatingTotals(
    context: CallContext,
    request: { readonly after?: Id<'Product'> | null; readonly limit?: number },
  ) {
    return this.ratingTotals.execute(context, request);
  }

  detachAuthor(context: CallContext, accountId: Id<'Account'>) {
    return this.detach.execute(context, { accountId });
  }

  sellerReviewCounts(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return this.countReviews.execute(context, {
      sellerId,
      windows: windows.map((w) => ({ from: w.from.toString(), to: w.to.toString() })),
    });
  }

  marketReviewCounts(
    context: CallContext,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return this.countMarket.execute(context, {
      windows: windows.map((w) => ({ from: w.from.toString(), to: w.to.toString() })),
    });
  }
}
