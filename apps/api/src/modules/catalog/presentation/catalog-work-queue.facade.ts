import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountPendingOffers } from '../application/use-cases/count-pending-offers.use-case';
import type { CountPendingRevisions } from '../application/use-cases/count-pending-revisions.use-case';
import type { ReadOfferReviewQueue } from '../application/use-cases/read-offer-review-queue.use-case';
import type { CountClaimsWithoutCertificate } from '../application/use-cases/count-claims-without-certificate.use-case';
import type { CountBrandMerges } from '../application/use-cases/count-brand-merges.use-case';
import type { CountCategoryProposals } from '../application/use-cases/count-category-proposals.use-case';
import type { CountPhotosNeedAttention } from '../application/use-cases/count-photos-need-attention.use-case';
import type { CountOfferChanges } from '../application/use-cases/count-offer-changes.use-case';
import type { CountOfferPostReviews } from '../application/use-cases/count-offer-post-reviews.use-case';
import type { CountDietReviews } from '../application/use-cases/count-diet-reviews.use-case';
import type { CatalogWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to each use case, so the gate runs. */
export class CatalogWorkQueueFacadeImplementation implements CatalogWorkQueueFacade {
  constructor(
    private readonly claimsWithoutCertificateUseCase: CountClaimsWithoutCertificate,
    private readonly pendingOffersUseCase: CountPendingOffers,
    private readonly pendingRevisionsUseCase: CountPendingRevisions,
    private readonly brandMergesUseCase: CountBrandMerges,
    private readonly categoryProposalsUseCase: CountCategoryProposals,
    private readonly offerReviewQueueUseCase: ReadOfferReviewQueue,
    private readonly photosNeedAttentionUseCase: CountPhotosNeedAttention,
    private readonly offerChangesUseCase: CountOfferChanges,
    private readonly offerPostReviewsUseCase: CountOfferPostReviews,
    private readonly dietReviewsUseCase: CountDietReviews,
  ) {}

  claimsWithoutCertificate(context: CallContext, query: WorkQueueCountQuery) {
    return this.claimsWithoutCertificateUseCase.execute(context, query);
  }

  pendingOffers(context: CallContext, query: WorkQueueCountQuery) {
    return this.pendingOffersUseCase.execute(context, query);
  }

  pendingRevisions(context: CallContext, query: WorkQueueCountQuery) {
    return this.pendingRevisionsUseCase.execute(context, query);
  }

  brandMerges(context: CallContext, query: WorkQueueCountQuery) {
    return this.brandMergesUseCase.execute(context, query);
  }

  offerReviewQueue(context: CallContext, query: { readonly now: Temporal.Instant }) {
    return this.offerReviewQueueUseCase.execute(context, query);
  }

  categoryProposals(context: CallContext, query: WorkQueueCountQuery) {
    return this.categoryProposalsUseCase.execute(context, query);
  }

  photosNeedAttention(context: CallContext, query: WorkQueueCountQuery) {
    return this.photosNeedAttentionUseCase.execute(context, query);
  }

  offerChanges(context: CallContext, query: WorkQueueCountQuery) {
    return this.offerChangesUseCase.execute(context, query);
  }

  offerPostReviews(context: CallContext, query: WorkQueueCountQuery) {
    return this.offerPostReviewsUseCase.execute(context, query);
  }

  dietReviews(context: CallContext, query: WorkQueueCountQuery) {
    return this.dietReviewsUseCase.execute(context, query);
  }
}
