import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CatalogFacade } from '../../catalog';
import type { OrderingFacade } from '../../ordering';
import type { ReviewsSettingsSource, TeamAccounts } from './ports/reviews-settings-source';
import type { BlockedWordCategories } from './ports/blocked-word-categories';
import type { ReviewRepository } from './ports/review.repository';
import type { ReplyTemplateRepository } from './ports/reply-template.repository';
import type { ReviewPhotoRepository } from './ports/review-photo.repository';
import type { ReviewerNames } from './ports/reviewer-names';
import type { ReviewsPolicy } from './ports/reviews-policy';
import type { SellerAffinity } from './ports/seller-affinity';
import type { SellerOverlapSource } from './ports/seller-overlap';

/** What every reviews use case may need; one object built from the same ports. */
export interface ReviewsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reviews: ReviewRepository;
  /** The photos of reviews (reviews v2 phase 6): rows only; the files are the photo flow's. */
  readonly photos: ReviewPhotoRepository;
  /** The shops' saved reply texts (reviews v2 phase 7). */
  readonly templates: ReplyTemplateRepository;
  /** The Market's live review settings (the settings module's, through its facade). */
  readonly settings: ReviewsSettingsSource;
  /** Team accounts, for the `internal` status. */
  readonly team: TeamAccounts;
  readonly policy: ReviewsPolicy;
  /** Eligibility is asked of ordering at write time; nothing of it is copied here. */
  readonly ordering: OrderingFacade;
  /** Offer to product, when an order line has only the offer. */
  readonly catalog: CatalogFacade;
  readonly names: ReviewerNames;
  readonly affinity: SellerAffinity;
  /** Facts for the same-address and same-payment-fingerprint signals (package 5). */
  readonly overlap: SellerOverlapSource;
  readonly audit: AuditWriter;
  /** Package 4b: the events the notices follow, written in the unit of the change. */
  readonly outbox: OutboxWriter;
  /** Spends an admin's two-step proof once, inside the unit that makes the change (ADR-0018). */
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /**
   * The categories of the live blocked words (unified blocked words phase 4): a held review names
   * them. Absent (tests), a hold carries the `profanity` signal alone.
   */
  readonly blockedWordCategories?: BlockedWordCategories;
}
