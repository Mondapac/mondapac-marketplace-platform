import { BLOCKED_WORD_CATEGORIES } from './application/ports/blocked-word-categories';
import { Temporal } from '@mondapac/shared-kernel';
import type { Clock } from '@mondapac/shared-kernel';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { CATALOG_FACADE, CatalogModule } from '../catalog';
import { IdentityModule } from '../identity';
import { SettingsModule } from '../settings';
import { ListsModule, registerLists } from '../lists';
import { REVIEWS_MODERATION_LISTS } from './application/moderation-saved-filter-list';
import { REVIEWS_LISTS } from './application/saved-filter-list';
import { ORDERING_FACADE, OrderingModule } from '../ordering';
import { CustomersModule } from '../customers';
import {
  REVIEWS_SETTINGS_SOURCE,
  TEAM_ACCOUNTS,
} from './application/ports/reviews-settings-source';
import { REVIEW_REPOSITORY } from './application/ports/review.repository';
import { REVIEW_PHOTO_REPOSITORY } from './application/ports/review-photo.repository';
import { REVIEW_PHOTO_FILES } from './application/ports/review-photo-files';
import type { ReviewPhotoDependencies } from './application/photo-flow';
import { AddReviewPhoto } from './application/use-cases/add-review-photo.use-case';
import { RemoveOwnReviewPhoto } from './application/use-cases/remove-own-review-photo.use-case';
import { ReadPublicReviewPhoto } from './application/use-cases/read-public-review-photo.use-case';
import { ReadOwnReviewPhoto } from './application/use-cases/read-own-review-photo.use-case';
import { ReadModerationReviewPhoto } from './application/use-cases/read-moderation-review-photo.use-case';
import { RemoveReviewPhotoAsModerator } from './application/use-cases/remove-review-photo-as-moderator.use-case';
import { SweepReviewPhotoFiles } from './application/use-cases/sweep-review-photo-files.use-case';
import { sweepReviewPhotoFilesJob } from './presentation/jobs/sweep-review-photo-files.job';
import { CUSTOMER_REVIEWS_READER } from './application/ports/customer-reviews.reader';
import type { AdminCustomerReviewsDependencies } from './application/admin-customer-reviews';
import { AdminCustomerHelpfulVotes } from './application/use-cases/admin-customer-helpful-votes.use-case';
import { AdminCustomerReviewReports } from './application/use-cases/admin-customer-review-reports.use-case';
import { AdminCustomerReviews } from './application/use-cases/admin-customer-reviews.use-case';
import { AdminCustomerSellerRatings } from './application/use-cases/admin-customer-seller-ratings.use-case';
import { ReviewAuthorOf } from './application/use-cases/review-author-of.use-case';
import { REVIEWER_NAMES } from './application/ports/reviewer-names';
import { REVIEWS_POLICY } from './application/ports/reviews-policy';
import { SELLER_AFFINITY } from './application/ports/seller-affinity';
import { SELLER_OVERLAP_SOURCE } from './application/ports/seller-overlap';
import type { ReviewsDependencies } from './application/reviews-dependencies';
import { CastHelpfulVote } from './application/use-cases/cast-helpful-vote.use-case';
import { ReportReviewAsBuyer } from './application/use-cases/report-review-as-buyer.use-case';
import { ListModerationQueue } from './application/use-cases/list-moderation-queue.use-case';
import { ModerateReview } from './application/use-cases/moderate-review.use-case';
import { RemoveReview } from './application/use-cases/remove-review.use-case';
import { ViewModerationReview } from './application/use-cases/view-moderation-review.use-case';
import { DeleteProductReview } from './application/use-cases/delete-product-review.use-case';
import { CountMarketReviews } from './application/use-cases/count-market-reviews.use-case';
import { ViewSellerOrderReviewState } from './application/use-cases/view-seller-order-review-state.use-case';
import { ListRecentlyHelpfulReviews } from './application/use-cases/list-recently-helpful.use-case';
import { CountSellerReviews } from './application/use-cases/count-seller-reviews.use-case';
import { DetachAuthor } from './application/use-cases/detach-author.use-case';
import { EditProductReview } from './application/use-cases/edit-product-review.use-case';
import { ListMyReviews } from './application/use-cases/list-my-reviews.use-case';
import { ListProductRatingTotals } from './application/use-cases/list-product-rating-totals.use-case';
import { ListProductReviews } from './application/use-cases/list-product-reviews.use-case';
import { EditReviewReply } from './application/use-cases/edit-review-reply.use-case';
import { ExportModerationReviews } from './application/use-cases/export-moderation-reviews.use-case';
import { ModerationModerateProbe } from './application/use-cases/moderation-moderate-probe.use-case';
import { ModerationRemoveProbe } from './application/use-cases/moderation-remove-probe.use-case';
import { QueryModerationReviews } from './application/use-cases/query-moderation-reviews.use-case';
import {
  MODERATION_ROW_KEYS,
  type ModerationListDependencies,
} from './application/moderation-list-flow';
import { ExportSellerReviews } from './application/use-cases/export-seller-reviews.use-case';
import { QuerySellerReviews } from './application/use-cases/query-seller-reviews.use-case';
import { SellerReviewReplyProbe } from './application/use-cases/seller-review-reply-probe.use-case';
import { SellerReviewReportProbe } from './application/use-cases/seller-review-report-probe.use-case';
import {
  SELLER_REVIEW_ROW_KEYS,
  type SellerReviewListDependencies,
} from './application/seller-review-list-flow';
import { ListSellerReviews } from './application/use-cases/list-seller-reviews.use-case';
import { ListReplyTemplates } from './application/use-cases/list-reply-templates.use-case';
import { CreateReplyTemplate } from './application/use-cases/create-reply-template.use-case';
import { EditReplyTemplate } from './application/use-cases/edit-reply-template.use-case';
import { DeleteReplyTemplate } from './application/use-cases/delete-reply-template.use-case';
import { REPLY_TEMPLATE_REPOSITORY } from './application/ports/reply-template.repository';
import { ViewSellerReviewStats } from './application/use-cases/view-seller-review-stats.use-case';
import { ReplyToReview } from './application/use-cases/reply-to-review.use-case';
import { ReportReview } from './application/use-cases/report-review.use-case';
import { ListToReview } from './application/use-cases/list-to-review.use-case';
import { RateSellerOrder } from './application/use-cases/rate-seller-order.use-case';
import { RebuildRatingSummaries } from './application/use-cases/rebuild-rating-summaries.use-case';
import { RemoveHelpfulVote } from './application/use-cases/remove-helpful-vote.use-case';
import { SubmitProductReview } from './application/use-cases/submit-product-review.use-case';
import { ViewCardRatings } from './application/use-cases/view-card-ratings.use-case';
import { ViewProductSummary } from './application/use-cases/view-product-summary.use-case';
import { ViewSellerSummary } from './application/use-cases/view-seller-summary.use-case';
import {
  CUSTOMER_REVIEWS_FACADE,
  REVIEWS_AUDIT_ACTIONS,
  REVIEWS_FACADE,
  REVIEWS_PERMISSIONS,
  REVIEWS_STEP_UP_ACTIONS,
} from './contracts';
import { REVIEWS_EVENTS } from './domain/events';
import { reviewsProviders } from './infrastructure/reviews-providers';
import {
  REVIEWS_WORK_QUEUE_COUNT_READER,
  type ReviewsWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { CountModerationHeldReviews } from './application/use-cases/count-moderation-held-reviews.use-case';
import { CountModerationDisputedReviews } from './application/use-cases/count-moderation-disputed-reviews.use-case';
import { CountModerationReportedReviews } from './application/use-cases/count-moderation-reported-reviews.use-case';
import { CountSellerUnansweredReviews } from './application/use-cases/count-seller-unanswered-reviews.use-case';
import { REVIEWS_WORK_QUEUE_FACADE } from './contracts/reviews-work-queue.facade';
import { ReviewsWorkQueueFacadeImplementation } from './presentation/reviews-work-queue.facade';
import { rebuildRatingSummariesJob } from './presentation/jobs/rebuild-rating-summaries.job';
import {
  AdminModerationController,
  BuyerReviewsController,
  PublicReviewsController,
} from './presentation/reviews.controller';
import { SellerReviewsController } from './presentation/seller-reviews.controller';
import {
  AdminReviewPhotosController,
  BuyerReviewPhotosController,
  PublicReviewPhotosController,
} from './presentation/review-photos.controller';
import { ReviewsFacadeImplementation } from './presentation/reviews.facade';
import { CustomerReviewsFacadeImplementation } from './presentation/customer-reviews.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: ReviewsDependencies) => U;

const PORTS: readonly [keyof ReviewsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['reviews', REVIEW_REPOSITORY],
  ['photos', REVIEW_PHOTO_REPOSITORY],
  ['templates', REPLY_TEMPLATE_REPOSITORY],
  ['settings', REVIEWS_SETTINGS_SOURCE],
  ['team', TEAM_ACCOUNTS],
  ['policy', REVIEWS_POLICY],
  ['ordering', ORDERING_FACADE],
  ['catalog', CATALOG_FACADE],
  ['names', REVIEWER_NAMES],
  ['affinity', SELLER_AFFINITY],
  ['overlap', SELLER_OVERLAP_SOURCE],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['blockedWordCategories', BLOCKED_WORD_CATEGORIES],
];

type CustomerReadClass<U> = new (gate: UseCaseGate, deps: AdminCustomerReviewsDependencies) => U;

/** The admin's reads of one customer (customers management phase 2b): their own, smaller deps. */
function customerReadProvider<U>(type: CustomerReadClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, CUSTOMER_REVIEWS_READER],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminCustomerReviewsDependencies['unitOfWork'],
      reader: AdminCustomerReviewsDependencies['reader'],
    ) => new type(gate, { unitOfWork, reader }),
  };
}

/** The repair job's interval: the smallest `reviews.summaryRebuildMinutes` of the hosted Markets. */
function summaryRebuildEvery(markets: MarketRegistry): Temporal.Duration {
  const minutes = markets
    .hostedMarketIds()
    .map((id) => markets.get(id).reviews?.summaryRebuildMinutes ?? 1440);
  return Temporal.Duration.from({ minutes: minutes.length === 0 ? 1440 : Math.min(...minutes) });
}

/** Every reviews use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as ReviewsDependencies,
      ),
  };
}

type PhotoUseCaseClass<U> = new (gate: UseCaseGate, deps: ReviewPhotoDependencies) => U;

/** The photo use cases (reviews v2 phase 6): the reviews ports plus the photos' files. */
function photoUseCaseProvider<U>(type: PhotoUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, REVIEW_PHOTO_FILES, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, photoFiles: unknown, ...values: unknown[]) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as ReviewsDependencies),
        photoFiles: photoFiles as ReviewPhotoDependencies['photoFiles'],
      }),
  };
}

type SellerListUseCaseClass<U> = new (gate: UseCaseGate, deps: SellerReviewListDependencies) => U;

/** The shop's review list and its export (super list 32) share one dependency object. */
function sellerListUseCaseProvider<U>(type: SellerListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      REVIEW_REPOSITORY,
      REVIEWS_SETTINGS_SOURCE,
      TEAM_ACCOUNTS,
      REVIEWS_POLICY,
      SellerReviewReplyProbe,
      SellerReviewReportProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: SellerReviewListDependencies['unitOfWork'],
      reviews: SellerReviewListDependencies['reviews'],
      settings: SellerReviewListDependencies['settings'],
      team: SellerReviewListDependencies['team'],
      policy: SellerReviewListDependencies['policy'],
      reply: SellerReviewReplyProbe,
      report: SellerReviewReportProbe,
      sheetWriter: SellerReviewListDependencies['sheetWriter'],
      clock: SellerReviewListDependencies['clock'],
    ) => {
      const [replyKey, reportKey] = SELLER_REVIEW_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        reviews,
        settings,
        team,
        policy,
        probes: { [replyKey]: reply, [reportKey]: report },
        sheetWriter,
        clock,
      });
    },
  };
}

type ModerationListUseCaseClass<U> = new (gate: UseCaseGate, deps: ModerationListDependencies) => U;

/** The admin moderation list and its export (super list 18) share one dependency object. */
function moderationListUseCaseProvider<U>(type: ModerationListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      REVIEW_REPOSITORY,
      ModerationModerateProbe,
      ModerationRemoveProbe,
      SHEET_WRITER,
      CLOCK,
      BLOCKED_WORD_CATEGORIES,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: ModerationListDependencies['unitOfWork'],
      reviews: ModerationListDependencies['reviews'],
      moderate: ModerationModerateProbe,
      remove: ModerationRemoveProbe,
      sheetWriter: ModerationListDependencies['sheetWriter'],
      clock: ModerationListDependencies['clock'],
      blockedWordCategories: ModerationListDependencies['blockedWordCategories'],
    ) => {
      const [moderateKey, removeKey] = MODERATION_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        reviews,
        probes: { [moderateKey]: moderate, [removeKey]: remove },
        sheetWriter,
        clock,
        blockedWordCategories,
      });
    },
  };
}

/**
 * Reviews (buyer reviews and ratings, package 1): product reviews, seller ratings, the automatic
 * checks, the insert-only moderation log and rebuilt rating summaries, in the `reviews` schema.
 * Eligibility is asked of ordering through its facade at write time. The Market's live review
 * settings (status, emergency stop, windows, publish mode, checks; off by default) are the settings
 * module's, read through its facade (reviews v2 phase 0). The admin moderation queue (package 2) publishes, hides, restores or removes a review with a reason
 * code, behind the admin's two-step proof. The seller's side (package 4) lists the shop's reviews, writes and edits one public reply and reports a review.
 */
@Module({
  imports: [
    OrderingModule,
    CatalogModule,
    IdentityModule,
    ListsModule,
    SettingsModule,
    // The team customer group of the `internal` status (reviews v2 phase 0, PR 1b).
    CustomersModule,
  ],
  controllers: [
    BuyerReviewsController,
    PublicReviewsController,
    AdminModerationController,
    SellerReviewsController,
    BuyerReviewPhotosController,
    PublicReviewPhotosController,
    AdminReviewPhotosController,
  ],
  providers: [
    PersistenceModule.outboxWriterFor('reviews'),
    PersistenceModule.auditWriterFor('reviews'),
    registerEvents('reviews', REVIEWS_EVENTS),
    registerAuditActions('reviews', REVIEWS_AUDIT_ACTIONS),
    registerPermissions('reviews', REVIEWS_PERMISSIONS),
    registerStepUpActions('reviews', REVIEWS_STEP_UP_ACTIONS),
    // The seller Reviews list's saved filters, through the generic routes of `lists` (rule 14).
    registerLists('reviews', [...REVIEWS_LISTS, ...REVIEWS_MODERATION_LISTS]),
    ...reviewsProviders,
    ...[
      CountSellerUnansweredReviews,
      CountModerationHeldReviews,
      CountModerationReportedReviews,
    ].map((useCase) => ({
      provide: useCase,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, REVIEWS_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: ReviewsWorkQueueCountReader,
      ) => new useCase(gate, { unitOfWork, counts }),
    })),
    {
      provide: CountModerationDisputedReviews,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, REVIEWS_WORK_QUEUE_COUNT_READER, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: ReviewsWorkQueueCountReader,
        clock: Clock,
      ) => new CountModerationDisputedReviews(gate, { unitOfWork, counts, clock }),
    },
    {
      provide: REVIEWS_WORK_QUEUE_FACADE,
      inject: [
        CountSellerUnansweredReviews,
        CountModerationHeldReviews,
        CountModerationReportedReviews,
        CountModerationDisputedReviews,
      ],
      useFactory: (
        unanswered: CountSellerUnansweredReviews,
        held: CountModerationHeldReviews,
        reported: CountModerationReportedReviews,
        disputed: CountModerationDisputedReviews,
      ) => new ReviewsWorkQueueFacadeImplementation(unanswered, held, reported, disputed),
    },
    ...[
      SubmitProductReview,
      EditProductReview,
      DeleteProductReview,
      RateSellerOrder,
      ListToReview,
      ListMyReviews,
      ListProductReviews,
      ViewProductSummary,
      ViewCardRatings,
      ViewSellerSummary,
      ListModerationQueue,
      ViewModerationReview,
      ModerateReview,
      RemoveReview,
      RebuildRatingSummaries,
      DetachAuthor,
      CountSellerReviews,
      CountMarketReviews,
      ViewSellerOrderReviewState,
      ListRecentlyHelpfulReviews,
      CastHelpfulVote,
      RemoveHelpfulVote,
      ReportReviewAsBuyer,
      ListProductRatingTotals,
      ListSellerReviews,
      ViewSellerReviewStats,
      ListReplyTemplates,
      CreateReplyTemplate,
      EditReplyTemplate,
      DeleteReplyTemplate,
      ReplyToReview,
      EditReviewReply,
      ReportReview,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[
      AddReviewPhoto,
      RemoveOwnReviewPhoto,
      ReadPublicReviewPhoto,
      ReadOwnReviewPhoto,
      ReadModerationReviewPhoto,
      RemoveReviewPhotoAsModerator,
      SweepReviewPhotoFiles,
    ].map((type) => photoUseCaseProvider(type as PhotoUseCaseClass<unknown>)),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    {
      provide: SellerReviewReplyProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new SellerReviewReplyProbe(gate),
    },
    {
      provide: SellerReviewReportProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new SellerReviewReportProbe(gate),
    },
    {
      provide: ModerationModerateProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ModerationModerateProbe(gate),
    },
    {
      provide: ModerationRemoveProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ModerationRemoveProbe(gate),
    },
    moderationListUseCaseProvider(QueryModerationReviews),
    moderationListUseCaseProvider(ExportModerationReviews),
    sellerListUseCaseProvider(QuerySellerReviews),
    sellerListUseCaseProvider(ExportSellerReviews),
    // Customers management phase 2b, part 3: the admin's reads of one customer's reviews.
    ...[
      AdminCustomerReviews,
      AdminCustomerSellerRatings,
      AdminCustomerHelpfulVotes,
      AdminCustomerReviewReports,
      ReviewAuthorOf,
    ].map((type) => customerReadProvider(type as CustomerReadClass<unknown>)),
    {
      provide: CUSTOMER_REVIEWS_FACADE,
      inject: [
        AdminCustomerReviews,
        AdminCustomerSellerRatings,
        AdminCustomerHelpfulVotes,
        AdminCustomerReviewReports,
        ReviewAuthorOf,
      ],
      useFactory: (
        reviews: AdminCustomerReviews,
        ratings: AdminCustomerSellerRatings,
        votes: AdminCustomerHelpfulVotes,
        reports: AdminCustomerReviewReports,
        author: ReviewAuthorOf,
      ) => new CustomerReviewsFacadeImplementation(reviews, ratings, votes, reports, author),
    },
    {
      provide: REVIEWS_FACADE,
      inject: [
        ViewProductSummary,
        ViewSellerSummary,
        DetachAuthor,
        ListProductRatingTotals,
        CountSellerReviews,
        CountMarketReviews,
        ViewSellerOrderReviewState,
        ListRecentlyHelpfulReviews,
      ],
      useFactory: (
        product: ViewProductSummary,
        seller: ViewSellerSummary,
        detach: DetachAuthor,
        totals: ListProductRatingTotals,
        count: CountSellerReviews,
        countMarket: CountMarketReviews,
        reviewState: ViewSellerOrderReviewState,
        recentlyHelpful: ListRecentlyHelpfulReviews,
      ) =>
        new ReviewsFacadeImplementation(
          product,
          seller,
          detach,
          totals,
          count,
          countMarket,
          reviewState,
          recentlyHelpful,
        ),
    },
    registerJobsFrom(
      'reviews',
      [RebuildRatingSummaries, MarketRegistry, SweepReviewPhotoFiles],
      (rebuild: RebuildRatingSummaries, markets: MarketRegistry, sweep: SweepReviewPhotoFiles) => [
        rebuildRatingSummariesJob(rebuild, summaryRebuildEvery(markets)),
        sweepReviewPhotoFilesJob(sweep),
      ],
    ),
  ],
  exports: [REVIEWS_FACADE, CUSTOMER_REVIEWS_FACADE, REVIEWS_WORK_QUEUE_FACADE],
})
export class ReviewsModule {}
