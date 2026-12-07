import { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import {
  BLOCKED_WORD_CATEGORIES,
  type BlockedWordCategories,
} from '../application/ports/blocked-word-categories';
import { LiveBlockedWordCategories } from './live-blocked-word-categories';
import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  REVIEWS_SETTINGS_SOURCE,
  TEAM_ACCOUNTS,
  type ReviewsSettingsSource,
  type TeamAccounts,
} from '../application/ports/reviews-settings-source';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { FacadeReviewsSettingsSource } from './facade-reviews-settings-source';
import { FacadeTeamAccounts } from './facade-team-accounts';
import { CUSTOMERS_READ_FACADE, type CustomersReadFacade } from '../../customers';
import {
  CUSTOMER_REVIEWS_READER,
  type CustomerReviewsReader,
} from '../application/ports/customer-reviews.reader';
import { REVIEW_REPOSITORY, type ReviewRepository } from '../application/ports/review.repository';
import { REVIEWER_NAMES, type ReviewerNames } from '../application/ports/reviewer-names';
import { REVIEWS_POLICY, type ReviewsPolicy } from '../application/ports/reviews-policy';
import { SELLER_AFFINITY, type SellerAffinity } from '../application/ports/seller-affinity';
import {
  SELLER_OVERLAP_SOURCE,
  type SellerOverlapSource,
} from '../application/ports/seller-overlap';
import { MARKET_LOCALES, type MarketLocales } from '../../../platform/languages/market-locales';
import { ConfigReviewsPolicy } from './config-reviews-policy';
import { PrismaCustomerReviewsReader } from './prisma-customer-reviews.reader';
import { PrismaReviewRepository } from './prisma-review.repository';
import { UnavailableSellerOverlap } from './unavailable-seller-overlap';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { IdentitySellerAffinity } from './identity-seller-affinity';
import { IdentityReviewerNames } from './identity-reviewer-names';
import {
  REVIEWS_WORK_QUEUE_COUNT_READER,
  type ReviewsWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { PrismaReviewsWorkQueueCountReader } from './prisma-work-queue-count.reader';
import {
  REVIEW_PHOTO_REPOSITORY,
  type ReviewPhotoRepository,
} from '../application/ports/review-photo.repository';
import { REVIEW_PHOTO_FILES, type ReviewPhotoFiles } from '../application/ports/review-photo-files';
import { MALWARE_SCANNER, type MalwareScanner } from '../../../platform/malware/malware-scanner';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import {
  REPLY_TEMPLATE_REPOSITORY,
  type ReplyTemplateRepository,
} from '../application/ports/reply-template.repository';
import { PrismaReplyTemplateRepository } from './prisma-reply-template.repository';
import { PrismaReviewPhotoRepository } from './prisma-review-photo.repository';
import { ScanningReviewPhotoFiles } from './scanning-review-photo-files';

/** Binds the ports of reviews. Only this layer may reach `PrismaService`. */
export const reviewsProviders: readonly FactoryProvider[] = [
  {
    provide: REVIEWS_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewsWorkQueueCountReader =>
      new PrismaReviewsWorkQueueCountReader(prisma),
  },
  {
    provide: REVIEW_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewRepository => new PrismaReviewRepository(prisma),
  },
  // Reviews v2 phase 7: the shops' saved reply texts.
  {
    provide: REPLY_TEMPLATE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReplyTemplateRepository =>
      new PrismaReplyTemplateRepository(prisma),
  },
  // Reviews v2 phase 6: the photos' rows, and their files (scanned, written again, stored).
  {
    provide: REVIEW_PHOTO_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewPhotoRepository =>
      new PrismaReviewPhotoRepository(prisma),
  },
  {
    provide: REVIEW_PHOTO_FILES,
    inject: [OBJECT_STORE, MALWARE_SCANNER],
    useFactory: (store: ObjectStore, scanner: MalwareScanner): ReviewPhotoFiles =>
      new ScanningReviewPhotoFiles(store, scanner),
  },
  {
    provide: CUSTOMER_REVIEWS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CustomerReviewsReader =>
      new PrismaCustomerReviewsReader(prisma),
  },
  // The live settings (reviews v2 phase 0) are the settings module's; read through its facade.
  {
    provide: REVIEWS_SETTINGS_SOURCE,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): ReviewsSettingsSource =>
      new FacadeReviewsSettingsSource(settings),
  },
  // The live blocked words' categories (unified blocked words phase 4): a held review names them.
  {
    provide: BLOCKED_WORD_CATEGORIES,
    inject: [LiveBlockedWords],
    useFactory: (live: LiveBlockedWords): BlockedWordCategories =>
      new LiveBlockedWordCategories(live),
  },
  // Team accounts (`internal` status): members of the customer group `reviews-team-group` names.
  {
    provide: TEAM_ACCOUNTS,
    inject: [CUSTOMERS_READ_FACADE],
    useFactory: (customers: CustomersReadFacade): TeamAccounts => new FacadeTeamAccounts(customers),
  },
  {
    provide: REVIEWS_POLICY,
    inject: [MarketRegistry, MARKET_LOCALES],
    useFactory: (markets: MarketRegistry, locales: MarketLocales): ReviewsPolicy =>
      new ConfigReviewsPolicy(markets, locales),
  },
  {
    provide: REVIEWER_NAMES,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): ReviewerNames => new IdentityReviewerNames(identity),
  },
  {
    provide: SELLER_AFFINITY,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): SellerAffinity => new IdentitySellerAffinity(identity),
  },
  {
    provide: SELLER_OVERLAP_SOURCE,
    useFactory: (): SellerOverlapSource => new UnavailableSellerOverlap(),
  },
];
