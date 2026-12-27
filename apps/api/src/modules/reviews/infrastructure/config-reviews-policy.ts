import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ReviewsPolicy, ReviewsSettings } from '../application/ports/reviews-policy';
import { BUYER_REPORT_REASONS } from '../domain/buyer-report';
import { QUICK_TAGS } from '../domain/quick-tags';
import { SELLER_RATING_REASONS } from '../domain/rules';

/**
 * The Market's review settings from Market config (the initial values of the live settings); none
 * configured means unavailable.
 */
export class ConfigReviewsPolicy implements ReviewsPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly locales?: MarketLocales,
  ) {}

  settings(market: MarketContext): ReviewsSettings | null {
    const config = this.markets.get(market.marketId);
    const reviews = config.reviews;
    if (reviews === undefined) return null;
    return {
      // The live settings' defaults; activeSettings lays the stored ones over them.
      status: 'on',
      productReviews: true,
      sellerRatings: true,
      publishMode: 'publish-clean',
      sellerReply: true,
      sellerReport: true,
      hideDisputedIllness: true,
      disputedIllnessCheckHours: 48,
      illnessTerms: reviews.illnessTerms,
      buyerReport: true,
      buyerReportThreshold: 2,
      buyerReportReasons: BUYER_REPORT_REASONS,
      quickTags: QUICK_TAGS,
      quickTagsMax: 3,
      // Photos are off until an admin switches them on (reviews v2 phase 6).
      photos: false,
      photosMax: 3,
      reviewWindowDays: reviews.reviewWindowDays,
      editWindowDays: reviews.editWindowDays,
      sellerRatingMinCount: reviews.sellerRatingMinCount,
      maxSubmissionsPerAccountPerDay: reviews.maxSubmissionsPerAccountPerDay,
      maxDisputedHoldsPerSellerPerDay: reviews.maxDisputedHoldsPerSellerPerDay,
      maxHelpfulVotesPerAccountPerDay: reviews.maxHelpfulVotesPerAccountPerDay,
      titleMaxLength: reviews.titleMaxLength,
      bodyMaxLength: reviews.bodyMaxLength,
      titleMode: 'optional',
      textMode: 'optional',
      titleMinLength: 0,
      bodyMinLength: 0,
      refundedOrders: true,
      pickupOrders: true,
      anonymous: true,
      askAsDescribed: true,
      askArrivedOk: true,
      arrivedReasons: SELLER_RATING_REASONS,
      replyEditWindowDays: reviews.replyEditWindowDays,
      replyMaxLength: reviews.replyMaxLength,
      pageSize: reviews.pageSize,
      defaultLocale: config.defaultLocale,
      // A review is written in a language the buyer may choose: the Published ones (ADR-0057).
      supportedLocales: this.locales?.published(market) ?? config.supportedLocales,
      textRules: {
        blockedTerms: reviews.autoChecks.blockedTerms,
        repeatedCharRun: reviews.autoChecks.repeatedCharRun,
        repeatedWordMinTokens: reviews.autoChecks.repeatedWordMinTokens,
        repeatedWordShareBps: reviews.autoChecks.repeatedWordShareBps,
      },
    };
  }
}
