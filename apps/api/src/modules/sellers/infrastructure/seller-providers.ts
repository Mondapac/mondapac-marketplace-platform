import type { FactoryProvider } from '@nestjs/common';
import type { IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { STEP_UP_CONSUMER, type StepUpProofConsumer } from '../../../platform/authz';
import { limitAdminNames } from '../../../platform/dated-limits';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { minimumOrderLimitEntry } from '../application/minimum-order-limit-audit';
import {
  MINIMUM_ORDER_LIMIT_ADMIN,
  type MinimumOrderLimitDependencies,
} from '../application/ports/minimum-order-limit-admin';
import {
  SELLERS_MINIMUM_ORDER_LIMIT_CANCEL_STEP_UP,
  SELLERS_MINIMUM_ORDER_LIMIT_CHANGE_STEP_UP,
} from '../contracts/step-up';
import { MINIMUM_ORDER_LIMITS } from '../domain/minimum-order';
import { DRAFTING_SWITCH, type DraftingSwitch } from '../application/ports/drafting-switch';
import {
  SERVICE_AREA_SET_LOCK,
  type ServiceAreaSetLock,
} from '../application/ports/service-area-set-lock';
import { PrismaServiceAreaSetLock } from './prisma-service-area-set-lock';
import { AREA_SELLER_COUNTS, type AreaSellerCounts } from '../application/ports/area-seller-counts';
import { PrismaAreaSellerCounts } from './prisma-area-seller-counts';
import { SELLER_AREA_STAMPS, type SellerAreaStamps } from '../application/ports/seller-area-stamps';
import { PrismaSellerAreaStamps } from './prisma-seller-area-stamps';
import {
  SERVICE_AREA_OUTLINE_BUILDER,
  SERVICE_AREA_RULES,
  type ServiceAreaOutlineBuilder,
  type ServiceAreaRuleSource,
} from '../application/ports/service-area-rules';
import { MarketConfigServiceAreaRules } from './market-config-service-area-rules';
import { PostalAreaOutlines } from '../../../platform/market-config/service-area-outline';
import { PrismaSellersWorkQueueCountReader } from './prisma-work-queue-count.reader';
import {
  SELLERS_WORK_QUEUE_COUNT_READER,
  type SellersWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import {
  AREA_WAITING_POLICY,
  AREA_WAITING_SECRETS,
  AREA_WAITING_STORE,
  type AreaWaitingPolicy,
  type AreaWaitingSecrets,
  type AreaWaitingStore,
} from '../application/ports/area-waiting';
import {
  APPLICATION_REMINDER_POLICY,
  APPLICATION_REMINDER_STORE,
  REMINDER_STOP_TOKENS,
  type ApplicationReminderPolicy,
  type ApplicationReminderStore,
  type ReminderStopTokens,
} from '../application/ports/application-reminders';
import {
  HmacReminderStopTokens,
  PrismaApplicationReminderStore,
  SettingsApplicationReminderPolicy,
} from './application-reminder-adapters';
import {
  HmacAreaWaitingSecrets,
  PlatformAreaWaitingPolicy,
  PrismaAreaWaitingStore,
} from './area-waiting-adapters';
import {
  SELLER_SIGN_UP_SWITCH,
  type SellerSignUpSwitch,
} from '../../../platform/market-config/seller-sign-up-switch';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { LiveCourierSwitches } from '../../../platform/market-config/courier-switches';
import { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import { CONNECTIONS, type Connections } from '../../../platform/connections/connections';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import {
  SELLER_ACCESS_CONTRACT,
  type SellerAccessContract,
} from '../../identity/contracts/seller-access.contract';
import {
  LOCATION_TIMEZONE_RESOLVER,
  type LocationTimezoneResolver,
} from '../application/ports/location-timezone-resolver';
import {
  SELLERS_BUSINESS_IDENTIFIER_CHECK,
  type BusinessIdentifierCheck,
} from '../contracts/business-identifier-check';
import { SchemeBusinessIdentifierCheck } from './scheme-business-identifier-check';
import {
  BUSINESS_IDENTIFIER_SCHEMES,
  type BusinessIdentifierSchemes,
} from '../application/ports/business-identifier-scheme';
import {
  BUSINESS_REGISTER_LOOKUPS,
  type BusinessRegisterLookups,
} from '../application/ports/business-register-lookup';
import { IDENTIFIER_INDEX, type IdentifierIndex } from '../application/ports/identifier-index';
import {
  SELLER_HEALTH_POLICY,
  type SellerHealthPolicy,
} from '../application/ports/seller-health-policy';
import {
  SELLER_HEALTH_REQUEST_STORE,
  type SellerHealthRequestStore,
} from '../application/ports/seller-health-request.store';
import {
  SELLER_HEALTH_ROSTER,
  type SellerHealthRoster,
} from '../application/ports/seller-health-roster';
import {
  SELLER_HEALTH_SIGNALS,
  type SellerHealthSignals,
} from '../application/ports/seller-health-signals';
import {
  SELLER_HEALTH_STORE,
  type SellerHealthStore,
} from '../application/ports/seller-health.store';
import { DefaultSellerHealthPolicy } from './default-seller-health-policy';
import { LateBoundSellerHealthSignals } from './late-bound-seller-health-signals';
import { PrismaSellerHealthRequestStore } from './prisma-seller-health-request.store';
import { PrismaSellerHealthRoster } from './prisma-seller-health-roster';
import { PrismaSellerHealthStore } from './prisma-seller-health.store';
import {
  ADMIN_FLAG_REPOSITORY,
  type AdminFlagRepository,
} from '../application/ports/admin-flag.repository';
import {
  IDENTIFIER_CLAIM_REPOSITORY,
  type IdentifierClaimRepository,
} from '../application/ports/identifier-claim.repository';
import {
  MINIMUM_ORDER_POLICY,
  type MinimumOrderPolicy,
} from '../application/ports/minimum-order-policy';
import {
  STORE_PROFILE_REPOSITORY,
  type StoreProfileRepository,
} from '../application/ports/store-profile.repository';
import {
  ADMIN_STORE_NAMES_READER,
  type AdminStoreNamesReader,
} from '../application/ports/admin-store-names.reader';
import {
  PUBLISHED_STORE_REPOSITORY,
  type PublishedStoreRepository,
} from '../application/ports/published-store.repository';
import { PrismaPublishedStoreRepository } from './prisma-published-store.repository';
import {
  BLOG_ACCESS_REPOSITORY,
  type BlogAccessRepository,
} from '../application/ports/blog-access.repository';
import { PrismaBlogAccessRepository } from './prisma-blog-access.repository';
import {
  CATEGORY_PROPOSALS_SETTING_REPOSITORY,
  type CategoryProposalsSettingRepository,
} from '../application/ports/category-proposals-setting.repository';
import {
  AI_ACCESS_SETTING_REPOSITORY,
  type AiAccessSettingRepository,
} from '../application/ports/ai-access-setting.repository';
import { PrismaAiAccessSettingRepository } from './prisma-ai-access-setting.repository';
import {
  OFFER_REVIEW_FLAGS_REPOSITORY,
  type OfferReviewFlagsRepository,
} from '../application/ports/offer-review-flags.repository';
import { PrismaOfferReviewFlagsRepository } from './prisma-offer-review-flags.repository';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { TAX_CONTROLS, type TaxControls } from '../application/ports/tax-controls';
import {
  ORDER_ALERTS_REPOSITORY,
  type OrderAlertsRepository,
} from '../application/ports/order-alerts.repository';
import {
  PLATFORM_ORDER_ALERTS,
  type PlatformOrderAlertsSource,
} from '../application/ports/platform-order-alerts';
import { MARKET_HOURS_SOURCE, type MarketHoursSource } from '../application/ports/market-hours';
import {
  REVIEW_ANSWER_POLICY,
  type ReviewAnswerPolicy,
} from '../application/ports/review-answer-policy';
import {
  STORE_HOURS_LIMITS_POLICY,
  type StoreHoursLimitsPolicy,
} from '../application/ports/store-hours-limits-policy';
import {
  STORE_HOURS_REPOSITORY,
  type StoreHoursRepository,
} from '../application/ports/store-hours.repository';
import { SettingsReviewAnswerPolicy } from './settings-review-answer-policy';
import { SettingsStoreHoursLimits } from './settings-store-hours-limits';
import { PrismaStoreHoursRepository } from './prisma-store-hours.repository';
import { LATER_ORDER_METHODS } from '../application/ports/later-order-methods';
import { MALWARE_SCANNER, type MalwareScanner } from '../../../platform/malware/malware-scanner';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import {
  BUYING_GATE_POLICY,
  BUYING_GATE_READER,
  BUYING_GATE_STATES,
  UNREGISTERED_SELLERS_TOPIC,
  type BuyingGatePolicy,
  type BuyingGateReader,
  type BuyingGateStateRepository,
  type UnregisteredSellersTopic,
} from '../application/ports/buying-gate';
import { SELLER_PLACED_ORDERS } from '../application/ports/seller-placed-orders';
import {
  TAX_EVIDENCE_INTAKE,
  TAX_EVIDENCE_POLICY,
  TAX_EVIDENCE_REPOSITORY,
  TAX_EVIDENCE_VAULT,
  type TaxEvidenceIntake,
  type TaxEvidencePolicy,
  type TaxEvidenceRepository,
  type TaxEvidenceVault,
} from '../application/ports/tax-evidence';
import {
  TAX_REASON_CIPHER,
  TAX_REGISTRATION_STORE,
  type TaxReasonCipher,
  type TaxRegistrationStore,
} from '../application/ports/tax-registration.store';
import { FacadeBuyingGatePolicy } from './facade-buying-gate-policy';
import { MarketDraftingSwitch } from './market-drafting-switch';
import { PrismaBuyingGateReader } from './prisma-buying-gate.reader';
import { PrismaBuyingGateStateRepository } from './prisma-buying-gate-states.repository';
import { LateBoundOwnCommissionRates } from './late-bound-own-commission-rates';
import {
  OWN_COMMISSION_RATES,
  type OwnCommissionRates,
} from '../application/ports/own-commission-rates';
import { LateBoundUnregisteredSellersTopic } from './late-bound-unregistered-sellers-topic';
import {
  ABANDONED_APPLICATION_STORE,
  APPLICATION_RETENTION_POLICY,
  SELLER_ACCESS_ERASER,
  SELLER_DRAFT_WORK,
  SELLER_STANDING_READER,
  type AbandonedApplicationStore,
  type ApplicationRetentionPolicy,
  type SellerAccessEraser,
  type SellerStandingReader,
} from '../application/ports/abandoned-applications';
import { LateBoundSellerDraftWork } from './late-bound-seller-draft-work';
import { registerSellerRetentionCounters } from './seller-retention-counters';
import { RuleApplicationRetention } from './rule-application-retention';
import { PrismaAbandonedApplicationStore } from './prisma-abandoned-application.store';
import { LateBoundSellerPlacedOrders } from './late-bound-seller-placed-orders';
import { RuleTaxEvidencePolicy } from './rule-tax-evidence-policy';
import {
  TERMS_ACCEPTANCE_POLICY,
  TERMS_REQUEST_REPOSITORY,
  type TermsAcceptancePolicy,
  type TermsRequestRepository,
} from '../application/ports/terms-requests';
import {
  PAYOUT_ACCOUNT_CASE_REPOSITORY,
  PAYOUT_ACCOUNT_FACTS,
  PAYOUT_ACCOUNT_POLICY,
  type PayoutAccountCaseRepository,
  type PayoutAccountFactsReader,
  type PayoutAccountPolicy,
} from '../application/ports/payout-account-cases';
import { FacadePayoutAccountPolicy } from './facade-payout-account-policy';
import { LateBoundPayoutAccountFacts } from './late-bound-payout-account-facts';
import { PrismaPayoutAccountCaseRepository } from './prisma-payout-account-case.repository';
import { FacadeTermsAcceptancePolicy } from './facade-terms-acceptance-policy';
import { PrismaTermsRequestRepository } from './prisma-terms-request.repository';
import { PrismaTaxEvidenceRepository } from './prisma-tax-evidence.repository';
import { TAX_CHECK_READER, type TaxCheckReader } from '../application/ports/tax-check.reader';
import { PrismaTaxCheckReader } from './prisma-tax-check.reader';
import { PrismaTaxRegistrationStore } from './prisma-tax-registration.store';
import { SubjectKeyTaxEvidenceVault, SubjectKeyTaxReasonCipher } from './subject-key-tax-evidence';
import { ScanningTaxEvidenceIntake } from './tax-evidence-intake';
import { STORE_OPEN_ORDERS } from '../application/ports/store-open-orders';
import { LateBoundLaterOrderMethods } from './late-bound-later-order-methods';
import { LateBoundStoreOpenOrders } from './late-bound-store-open-orders';
import { SettingsMarketHours } from './settings-market-hours';
import { PrismaOrderAlertsRepository } from './prisma-order-alerts.repository';
import { SettingsPlatformOrderAlerts } from './settings-platform-order-alerts';
import { PrismaCategoryProposalsSettingRepository } from './prisma-category-proposals-setting.repository';
import {
  SELLER_BUSINESS_ACTIVITY_REPOSITORY,
  type SellerBusinessActivityRepository,
} from '../application/ports/seller-business-activity.repository';
import { CULTURE_DIRECTORY } from '../application/ports/culture-directory';
import { SELLER_CERTIFICATE_DIRECTORY } from '../application/ports/seller-certificate-directory';
import { STORE_CERTIFICATE_LABELS } from '../application/ports/store-certificate-labels';
import {
  SELLER_CULTURE_REPOSITORY,
  type SellerCultureRepository,
} from '../application/ports/seller-culture.repository';
import { PrismaSellerCultureRepository } from './prisma-seller-culture.repository';
import {
  LateBoundCultureDirectory,
  LateBoundSellerCertificateDirectory,
  LateBoundStoreCertificateLabels,
} from './late-bound-directories';
import {
  BUSINESS_ACTIVITY_DIRECTORY,
  BUSINESS_ACTIVITY_LABELS,
  BUSINESS_ACTIVITY_CHECKLISTS,
} from '../application/ports/business-activity-directory';
import { SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY } from '../application/ports/seller-activity-change-request.repository';
import type { SellerActivityChangeRequestRepository } from '../application/ports/seller-activity-change-request.repository';
import { PrismaSellerActivityChangeRequestRepository } from './prisma-seller-activity-change-request.repository';
import { LateBoundBusinessActivityDirectory } from './late-bound-business-activity-directory';
import { SELLER_ACTIVITY_REQUEST_REPOSITORY } from '../application/ports/seller-activity-request.repository';
import type { SellerActivityRequestRepository } from '../application/ports/seller-activity-request.repository';
import { PrismaSellerActivityRequestRepository } from './prisma-seller-activity-request.repository';
import { PrismaSellerBusinessActivityRepository } from './prisma-seller-business-activity.repository';
import {
  AREA_NAME_SOURCE,
  SERVICE_AREA_NAMES_REPOSITORY,
  type AreaNameSource,
  type ServiceAreaNamesRepository,
} from '../application/ports/service-area-names.repository';
import { CLOCK } from '../../../platform/clock/clock.module';
import {
  RETENTION_PERIODS,
  RetentionCounters,
  type RetentionPeriods,
} from '../../../platform/retention/retention-periods';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { Clock } from '@mondapac/shared-kernel';
import {
  BUSINESS_MATCH_READER,
  type BusinessMatchReader,
} from '../application/ports/business-match.reader';
import { PrismaBusinessMatchReader } from './prisma-business-match.reader';
import {
  SELLING_FACTS_REPOSITORY,
  type SellingFactsRepository,
} from '../application/ports/selling-facts.repository';
import { CHANGE_NOTE_CIPHER, type ChangeNoteCipher } from '../application/ports/change-note-cipher';
import {
  CHANGES_REQUEST_REPOSITORY,
  type ChangesRequestRepository,
} from '../application/ports/changes-request.repository';
import { PrismaChangesRequestRepository } from './prisma-changes-request.repository';
import { SubjectKeyChangeNoteCipher } from './subject-key-change-note-cipher';
import {
  REVIEW_CHECK_REPOSITORY,
  type ReviewCheckRepository,
} from '../application/ports/review-check.repository';
import {
  SELLER_ACCESS_DECIDER,
  type SellerAccessDecider,
} from '../application/ports/seller-access-decider';
import { RATE_COUNTER_KEYS, type RateCounterKeys } from '../application/ports/rate-counter-keys';
import {
  RATE_COUNTER_REPOSITORY,
  type RateCounterRepository,
} from '../application/ports/rate-counter.repository';
import {
  REGISTER_CHECK_REPOSITORY,
  type RegisterCheckRepository,
} from '../application/ports/register-check.repository';
import {
  REGISTER_LOOKUP_POLICY,
  type RegisterLookupPolicy,
} from '../application/ports/register-lookup-policy';
import {
  REGISTERED_SELLER_SOURCE,
  type RegisteredSellerSource,
} from '../application/ports/registered-seller-source';
import { SELLER_FILE_CIPHER, type SellerFileCipher } from '../application/ports/seller-file-cipher';
import {
  SELLER_FILE_REPOSITORY,
  type SellerFileRepository,
} from '../application/ports/seller-file.repository';
import {
  ADDRESS_FORMATS,
  ONBOARDING_AREAS,
  SERVICE_AREAS,
  TIMEZONE_RESOLVER,
  type AddressFormats,
  type OnboardingAreas,
  type ServiceAreas,
  type TimezoneResolver,
} from '../application/ports/seller-market-formats';
import {
  SELLER_MARKET_POLICY,
  type SellerMarketPolicy,
} from '../application/ports/seller-market-policy';
import {
  SELLER_LIST_REPOSITORY,
  type SellerListRepository,
} from '../application/ports/seller-list.repository';
import {
  SHOP_SLUG_REPOSITORY,
  type ShopSlugRepository,
} from '../application/ports/shop-slug.repository';
import {
  TAX_PROFILE_REPOSITORY,
  type TaxProfileRepository,
} from '../application/ports/tax-profile.repository';
import { HmacIdentifierIndex } from './hmac-identifier-index';
import { HmacRateCounterKeys, localSellersSecret } from './hmac-rate-counter-keys';
import { MarketConfigIdentifierSchemes } from './identifier-schemes';
import { NoneLocationTimezoneResolver } from './location-timezone-resolvers';
import { MarketConfigRegisterLookupPolicy } from './market-config-register-lookup-policy';
import { PrismaRegisterCheckRepository } from './prisma-register-check.repository';
import { PrismaReviewCheckRepository } from './prisma-review-check.repository';
import { PrismaIdentifierClaimRepository } from './prisma-identifier-claim.repository';
import { PrismaAdminFlagRepository } from './prisma-admin-flag.repository';
import {
  minimumOrderLimitRepository,
  minimumOrderMaxOfFile,
  StoredMinimumOrderPolicy,
} from './stored-minimum-order-policy';
import { PrismaSellingFactsRepository } from './prisma-selling-facts.repository';
import { PrismaStoreProfileRepository } from './prisma-store-profile.repository';
import { prismaStoreNameScanSourceProvider } from './prisma-blocked-content-scan';
import { PrismaSellerMapReader } from './prisma-seller-map.reader';
import { SELLER_MAP_READER, type SellerMapReader } from '../application/ports/seller-map.reader';
import { PrismaAdminStoreNamesReader } from './prisma-admin-store-names.reader';
import { IdentitySellerAccessDecider } from './identity-seller-access-decider';
import {
  MarketConfigRegisterLookups,
  availableRegisterAdapterCodes,
  registerAccessKeyed,
  registerAdaptersOf,
} from './register-lookups';
import { IdentityRegisteredSellers } from './identity-registered-sellers';
import { DirectoryServiceAreas, MarketConfigSellerFormats } from './market-config-seller-formats';
import { MarketConfigSellerPolicy } from './market-config-seller-policy';
import { PrismaRateCounterRepository } from './prisma-rate-counter.repository';
import { PrismaSellerFileRepository } from './prisma-seller-file.repository';
import { CachedAreaNameSource } from './cached-area-name-source';
import { PrismaServiceAreaNamesRepository } from './prisma-service-area-names.repository';
import { PrismaSellerListRepository } from './prisma-seller-list.repository';
import { PrismaShopSlugRepository } from './prisma-shop-slug.repository';
import { PrismaTaxProfileRepository } from './prisma-tax-profile.repository';
import {
  TAX_REGISTRATION_READER,
  type TaxRegistrationReader,
} from '../application/ports/tax-registration.reader';
import {
  APPROVED_NUMBER_CHECK_READER,
  type ApprovedNumberCheckReader,
} from '../application/ports/approved-number-check.reader';
import { PrismaApprovedNumberCheckReader } from './prisma-approved-number-check.reader';
import { PrismaTaxRegistrationReader } from './prisma-tax-registration.reader';
import {
  SETUP_PROGRESS_READER,
  type SetupProgressReader,
} from '../application/ports/setup-progress.reader';
import {
  APPROVED_SELLERS_PAGE_READER,
  type ApprovedSellersPageReader,
} from '../application/ports/approved-sellers.reader';
import { PrismaApprovedSellersReader } from './prisma-approved-sellers.reader';
import { PrismaSetupProgressReader } from './prisma-setup-progress.reader';
import { SubjectKeySellerFileCipher } from './subject-key-seller-file-cipher';
import {
  BUSINESS_FILE_REVISION_REPOSITORY,
  type BusinessFileRevisionRepository,
} from '../application/ports/business-file-revision.repository';
import {
  REGISTER_NAME_HASHER,
  type RegisterNameHasher,
} from '../application/ports/register-name-hasher';
import {
  REVISION_CONTENT_SEALER,
  type RevisionContentSealer,
} from '../application/ports/revision-content-sealer';
import { PrismaBusinessFileRevisionRepository } from './prisma-business-file-revision.repository';
import {
  SELLER_APPROVED_SPANS_SOURCE,
  type SellerApprovedSpansSource,
} from '../application/ports/seller-approved-spans';
import {
  SELLER_ACCESS_READER,
  type SellerAccessReader,
} from '../application/ports/seller-access-reader';
import {
  SELLER_ACCESS_STATE_SOURCE,
  SELLER_ACCOUNT_DIRECTORY,
  type SellerAccessStateSource,
  type SellerAccountDirectory,
} from '../application/ports/seller-account-directory';
import { REVIEWER_NOTIFIER, type ReviewerNotifier } from '../application/ports/reviewer-notifier';
import {
  IdentitySellerAccess,
  IdentitySellerApprovedSpans,
  IdentitySellerAccessEraser,
  IdentitySellerStanding,
  IdentitySellerAccessStates,
  IdentitySellerAccountDirectory,
} from './identity-seller-access';
import { IdentityTeamMemberLabels } from './identity-team-member-labels';
import {
  TEAM_MEMBER_LABEL_SOURCE,
  type TeamMemberLabelSource,
} from '../application/ports/team-member-labels';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { IdentityReviewerNotifier } from './identity-reviewer-notifier';
import { ConfigSellerMailPolicy, IdentitySellerOwnerContact } from './ai-access-notice-adapters';
import {
  SELLER_MAIL_POLICY,
  SELLER_OWNER_CONTACT,
  type SellerMailPolicy,
  type SellerOwnerContact,
} from '../application/ports/ai-access-notice.ports';
import { SubjectKeyRegisterNameHasher } from './subject-key-register-name-hasher';
import { SubjectKeyRevisionContentSealer } from './subject-key-revision-content-sealer';

/** One adapter serves both Market-format ports; a token of its own lets them share it. */
const SELLER_FORMATS = Symbol('SELLER_FORMATS');

/** The sellers stack secret (data design 4.4): one secret, an HKDF label per keyed hash. */
const SELLERS_SECRET = Symbol('SELLERS_SECRET');

/**
 * Binds the ports of sellers. They live in `infrastructure/` because only this layer may reach
 * `PrismaService`, the subject-key service and identity's seller-access contract
 * (dependency-cruiser `persistence-internals-are-private`, `subject-keys-only-in-infrastructure`,
 * `seller-access-contract-is-for-sellers`).
 */
export const sellerProviders: readonly FactoryProvider[] = [
  {
    provide: SELLERS_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService, SELLER_HEALTH_STORE, TAX_CHECK_READER],
    useFactory: (
      prisma: PrismaService,
      healthStore: SellerHealthStore,
      taxChecks: TaxCheckReader,
    ): SellersWorkQueueCountReader =>
      new PrismaSellersWorkQueueCountReader(prisma, healthStore, taxChecks),
  },
  {
    provide: SELLER_FILE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerFileRepository =>
      new PrismaSellerFileRepository(prisma),
  },
  {
    provide: SELLER_LIST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerListRepository =>
      new PrismaSellerListRepository(prisma),
  },
  {
    provide: SHOP_SLUG_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShopSlugRepository => new PrismaShopSlugRepository(prisma),
  },
  {
    provide: RATE_COUNTER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RateCounterRepository =>
      new PrismaRateCounterRepository(prisma),
  },
  {
    provide: DRAFTING_SWITCH,
    inject: [MarketRegistry, APP_CONFIG],
    useFactory: (markets: MarketRegistry, config: AppConfig): DraftingSwitch =>
      new MarketDraftingSwitch(markets, config.sellerDraftingBeforeApproval),
  },
  {
    // The local stand-in of the sellers stack secret refuses production (data design 4.4; K1).
    provide: SELLERS_SECRET,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): Uint8Array => localSellersSecret(config),
  },
  {
    provide: RATE_COUNTER_KEYS,
    inject: [SELLERS_SECRET],
    useFactory: (secret: Uint8Array): RateCounterKeys => new HmacRateCounterKeys(secret),
  },
  {
    provide: IDENTIFIER_INDEX,
    inject: [SELLERS_SECRET],
    useFactory: (secret: Uint8Array): IdentifierIndex => new HmacIdentifierIndex(secret),
  },
  {
    // The same schemes for another module's business identifier (agents join, ADR-0045 d8).
    provide: SELLERS_BUSINESS_IDENTIFIER_CHECK,
    inject: [BUSINESS_IDENTIFIER_SCHEMES],
    useFactory: (schemes: BusinessIdentifierSchemes): BusinessIdentifierCheck =>
      new SchemeBusinessIdentifierCheck(schemes),
  },
  {
    // The start-up check of design 4.2: a hosted Market naming a scheme with no adapter throws here.
    provide: BUSINESS_IDENTIFIER_SCHEMES,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): BusinessIdentifierSchemes =>
      new MarketConfigIdentifierSchemes(markets),
  },
  {
    provide: TAX_PROFILE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxProfileRepository =>
      new PrismaTaxProfileRepository(prisma),
  },
  // Tax section PR 0.5: an admin's changes of a tax registration, with their evidence.
  {
    provide: TAX_REGISTRATION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxRegistrationStore =>
      new PrismaTaxRegistrationStore(prisma),
  },
  // Tax section PR 1.2: the monthly register check and its queue.
  {
    provide: TAX_CHECK_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxCheckReader => new PrismaTaxCheckReader(prisma),
  },
  {
    provide: TAX_EVIDENCE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxEvidenceRepository =>
      new PrismaTaxEvidenceRepository(prisma),
  },
  {
    provide: TAX_EVIDENCE_VAULT,
    inject: [OBJECT_STORE, SUBJECT_KEY_SERVICE],
    useFactory: (store: ObjectStore, keys: SubjectKeyService): TaxEvidenceVault =>
      new SubjectKeyTaxEvidenceVault(store, keys),
  },
  {
    provide: TAX_EVIDENCE_INTAKE,
    inject: [MALWARE_SCANNER],
    useFactory: (scanner: MalwareScanner): TaxEvidenceIntake =>
      new ScanningTaxEvidenceIntake(scanner),
  },
  {
    provide: TAX_EVIDENCE_POLICY,
    inject: [RETENTION_PERIODS],
    useFactory: (periods: RetentionPeriods): TaxEvidencePolicy =>
      new RuleTaxEvidencePolicy(periods),
  },
  {
    provide: Symbol('sellers:retention-counters'),
    inject: [
      MarketRegistry,
      UNIT_OF_WORK,
      TAX_EVIDENCE_REPOSITORY,
      AREA_WAITING_STORE,
      RetentionCounters,
    ],
    useFactory: (
      markets: MarketRegistry,
      unitOfWork: UnitOfWork,
      evidence: TaxEvidenceRepository,
      waiting: AreaWaitingStore,
      counters: RetentionCounters,
    ): true =>
      registerSellerRetentionCounters({ markets, unitOfWork, evidence, waiting, counters }),
  },
  // Seller sign-up journey PR 1.4: the waiting list of areas that take no sellers yet.
  {
    provide: AREA_WAITING_STORE,
    inject: [PrismaService, SUBJECT_KEY_SERVICE],
    useFactory: (prisma: PrismaService, keys: SubjectKeyService): AreaWaitingStore =>
      new PrismaAreaWaitingStore(prisma, keys),
  },
  {
    provide: AREA_WAITING_SECRETS,
    inject: [SELLERS_SECRET],
    useFactory: (secret: Uint8Array): AreaWaitingSecrets => new HmacAreaWaitingSecrets(secret),
  },
  {
    provide: AREA_WAITING_POLICY,
    inject: [MarketRegistry, RETENTION_PERIODS, SELLER_SIGN_UP_SWITCH],
    useFactory: (
      markets: MarketRegistry,
      periods: RetentionPeriods,
      signUp: SellerSignUpSwitch,
    ): AreaWaitingPolicy => new PlatformAreaWaitingPolicy(markets, periods, signUp),
  },
  // Seller sign-up journey PR 4.1: the reminders of unfinished applications.
  {
    provide: APPLICATION_REMINDER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ApplicationReminderStore =>
      new PrismaApplicationReminderStore(prisma),
  },
  {
    provide: REMINDER_STOP_TOKENS,
    inject: [SELLERS_SECRET],
    useFactory: (secret: Uint8Array): ReminderStopTokens => new HmacReminderStopTokens(secret),
  },
  {
    provide: APPLICATION_REMINDER_POLICY,
    inject: [SETTINGS_FACADE, SELLER_SIGN_UP_SWITCH],
    useFactory: (settings: SettingsFacade, signUp: SellerSignUpSwitch): ApplicationReminderPolicy =>
      new SettingsApplicationReminderPolicy(settings, signUp),
  },
  {
    provide: TAX_REASON_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): TaxReasonCipher => new SubjectKeyTaxReasonCipher(keys),
  },
  {
    provide: BUYING_GATE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BuyingGateReader => new PrismaBuyingGateReader(prisma),
  },
  {
    provide: BUYING_GATE_STATES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BuyingGateStateRepository =>
      new PrismaBuyingGateStateRepository(prisma),
  },
  {
    provide: TERMS_ACCEPTANCE_POLICY,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): TermsAcceptancePolicy =>
      new FacadeTermsAcceptancePolicy(settings),
  },
  {
    provide: TERMS_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TermsRequestRepository =>
      new PrismaTermsRequestRepository(prisma),
  },
  {
    provide: PAYOUT_ACCOUNT_POLICY,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): PayoutAccountPolicy =>
      new FacadePayoutAccountPolicy(settings),
  },
  {
    provide: PAYOUT_ACCOUNT_FACTS,
    useFactory: (): PayoutAccountFactsReader => new LateBoundPayoutAccountFacts(),
  },
  {
    provide: PAYOUT_ACCOUNT_CASE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutAccountCaseRepository =>
      new PrismaPayoutAccountCaseRepository(prisma),
  },
  {
    provide: BUYING_GATE_POLICY,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): BuyingGatePolicy =>
      new FacadeBuyingGatePolicy(settings),
  },
  // Bound to commission-payouts at start by SellerOwnRatesModule.
  {
    provide: OWN_COMMISSION_RATES,
    useFactory: (): OwnCommissionRates => new LateBoundOwnCommissionRates(),
  },
  // Bound to tax at start by SellerTaxTopicsModule.
  {
    provide: UNREGISTERED_SELLERS_TOPIC,
    useFactory: (): UnregisteredSellersTopic => new LateBoundUnregisteredSellersTopic(),
  },
  {
    provide: APPLICATION_RETENTION_POLICY,
    inject: [MarketRegistry, RETENTION_PERIODS],
    useFactory: (markets: MarketRegistry, periods: RetentionPeriods): ApplicationRetentionPolicy =>
      new RuleApplicationRetention(markets, periods),
  },
  {
    provide: ABANDONED_APPLICATION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AbandonedApplicationStore =>
      new PrismaAbandonedApplicationStore(prisma),
  },
  // Bound to catalog and pricing at start by SellerDraftWorkModule.
  { provide: SELLER_DRAFT_WORK, useFactory: () => new LateBoundSellerDraftWork() },
  {
    provide: SELLER_ACCESS_ERASER,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerAccessEraser =>
      new IdentitySellerAccessEraser(identity),
  },
  {
    provide: SELLER_STANDING_READER,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerStandingReader =>
      new IdentitySellerStanding(identity),
  },
  // Bound to ordering at start by SellerTaxRegistrationModule.
  { provide: SELLER_PLACED_ORDERS, useFactory: () => new LateBoundSellerPlacedOrders() },
  {
    provide: TAX_REGISTRATION_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxRegistrationReader =>
      new PrismaTaxRegistrationReader(prisma),
  },
  {
    provide: APPROVED_NUMBER_CHECK_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ApprovedNumberCheckReader =>
      new PrismaApprovedNumberCheckReader(prisma),
  },
  {
    provide: APPROVED_SELLERS_PAGE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ApprovedSellersPageReader =>
      new PrismaApprovedSellersReader(prisma),
  },
  {
    provide: SETUP_PROGRESS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SetupProgressReader =>
      new PrismaSetupProgressReader(prisma),
  },
  {
    provide: SELLER_FILE_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): SellerFileCipher => new SubjectKeySellerFileCipher(keys),
  },
  {
    // Slice 5a: the store of revisions and the sealer of their content. No use case injects them
    // before slice 5b.
    provide: BUSINESS_FILE_REVISION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BusinessFileRevisionRepository =>
      new PrismaBusinessFileRevisionRepository(prisma),
  },
  {
    provide: REVISION_CONTENT_SEALER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): RevisionContentSealer =>
      new SubjectKeyRevisionContentSealer(keys),
  },
  {
    provide: REGISTER_NAME_HASHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): RegisterNameHasher =>
      new SubjectKeyRegisterNameHasher(keys),
  },
  {
    provide: SELLER_MARKET_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): SellerMarketPolicy =>
      new MarketConfigSellerPolicy(markets),
  },
  {
    provide: SELLER_FORMATS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new MarketConfigSellerFormats(markets),
  },
  {
    provide: ADDRESS_FORMATS,
    inject: [SELLER_FORMATS],
    useFactory: (formats: MarketConfigSellerFormats): AddressFormats => formats,
  },
  {
    provide: TIMEZONE_RESOLVER,
    inject: [SELLER_FORMATS],
    useFactory: (formats: MarketConfigSellerFormats): TimezoneResolver => formats,
  },
  {
    provide: SERVICE_AREAS,
    inject: [SERVICE_AREA_READER],
    useFactory: (directory: ServiceAreaReader): ServiceAreas =>
      new DirectoryServiceAreas(directory),
  },
  {
    provide: ONBOARDING_AREAS,
    inject: [SERVICE_AREA_READER],
    useFactory: (directory: ServiceAreaReader): OnboardingAreas =>
      new DirectoryServiceAreas(directory),
  },
  {
    // The `none` adapter until Market configuration can name another
    // (`sellers.locationTimezone.adapter`, spike 3 record; a shared-file change).
    provide: LOCATION_TIMEZONE_RESOLVER,
    useFactory: (): LocationTimezoneResolver => new NoneLocationTimezoneResolver(),
  },
  {
    provide: REGISTER_CHECK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RegisterCheckRepository =>
      new PrismaRegisterCheckRepository(prisma),
  },
  {
    // The start-up check of design 4.2 (Hassan L3): a hosted Market naming a register adapter this
    // environment does not have throws here, so the Region Stack does not start.
    provide: REGISTER_LOOKUP_POLICY,
    inject: [MarketRegistry, APP_CONFIG, LiveBusinessRegisterSwitch, CONNECTIONS],
    useFactory: (
      markets: MarketRegistry,
      config: AppConfig,
      register: LiveBusinessRegisterSwitch,
      connections: Connections,
    ): RegisterLookupPolicy =>
      new MarketConfigRegisterLookupPolicy(markets, availableRegisterAdapterCodes(config), {
        on: (marketId) => register.isOn(marketId),
        keyed: registerAccessKeyed(connections),
      }),
  },
  {
    // The adapters of this environment: the `fake` only where a development or test start is
    // explicit (it answers from a table and refuses production); `abr` with the access key each
    // Market has on Settings > Connections (ADR-0080).
    provide: BUSINESS_REGISTER_LOOKUPS,
    inject: [REGISTER_LOOKUP_POLICY, APP_CONFIG, CONNECTIONS],
    useFactory: (
      policy: RegisterLookupPolicy,
      config: AppConfig,
      connections: Connections,
    ): BusinessRegisterLookups =>
      new MarketConfigRegisterLookups(policy, registerAdaptersOf(config, connections)),
  },
  {
    provide: REGISTERED_SELLER_SOURCE,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): RegisteredSellerSource =>
      new IdentityRegisteredSellers(identity),
  },
  {
    // Slice 5b: the access state `identity` holds, read live (design 7.2), and the request to
    // tell the reviewers of a waiting application (design 7.5; identity design 8.7).
    provide: SELLER_ACCESS_READER,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerAccessReader =>
      new IdentitySellerAccess(identity),
  },
  {
    provide: SELLER_APPROVED_SPANS_SOURCE,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerApprovedSpansSource =>
      new IdentitySellerApprovedSpans(identity),
  },
  {
    // Seller operations P-E: names and roles of the team members a minimum-order history names.
    provide: TEAM_MEMBER_LABEL_SOURCE,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): TeamMemberLabelSource =>
      new IdentityTeamMemberLabels(identity),
  },
  {
    // Slice 6b: state, owner and the ids by state of `identity`'s admin read, for the list.
    provide: SELLER_ACCOUNT_DIRECTORY,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerAccountDirectory =>
      new IdentitySellerAccountDirectory(identity),
  },
  {
    provide: SELLER_ACCESS_STATE_SOURCE,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerAccessStateSource =>
      new IdentitySellerAccessStates(identity),
  },
  {
    // Hassan L4: the Seller Owner's address and the Market's mail sender, for the AI switch-on mail.
    provide: SELLER_OWNER_CONTACT,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): SellerOwnerContact =>
      new IdentitySellerOwnerContact(identity),
  },
  {
    provide: SELLER_MAIL_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): SellerMailPolicy => new ConfigSellerMailPolicy(markets),
  },
  {
    provide: REVIEWER_NOTIFIER,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): ReviewerNotifier =>
      new IdentityReviewerNotifier(identity),
  },
  // Slice 7a-decide: the review checks, the identifier claims, the admin flags, and the decision
  // calls of `identity` (design 7.3; R-1).
  {
    provide: CHANGES_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ChangesRequestRepository =>
      new PrismaChangesRequestRepository(prisma),
  },
  {
    provide: CHANGE_NOTE_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): ChangeNoteCipher => new SubjectKeyChangeNoteCipher(keys),
  },
  {
    provide: REVIEW_CHECK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewCheckRepository =>
      new PrismaReviewCheckRepository(prisma),
  },
  {
    provide: IDENTIFIER_CLAIM_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): IdentifierClaimRepository =>
      new PrismaIdentifierClaimRepository(prisma),
  },
  {
    provide: ADMIN_FLAG_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminFlagRepository =>
      new PrismaAdminFlagRepository(prisma),
  },
  {
    provide: SELLER_ACTIVITY_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerActivityRequestRepository =>
      new PrismaSellerActivityRequestRepository(prisma),
  },
  {
    provide: SELLER_BUSINESS_ACTIVITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerBusinessActivityRepository =>
      new PrismaSellerBusinessActivityRepository(prisma),
  },
  {
    provide: SELLER_CULTURE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerCultureRepository =>
      new PrismaSellerCultureRepository(prisma),
  },
  {
    provide: CULTURE_DIRECTORY,
    useFactory: (): LateBoundCultureDirectory => new LateBoundCultureDirectory(),
  },
  {
    provide: SELLER_CERTIFICATE_DIRECTORY,
    useFactory: (): LateBoundSellerCertificateDirectory =>
      new LateBoundSellerCertificateDirectory(),
  },
  {
    provide: STORE_CERTIFICATE_LABELS,
    useFactory: (): LateBoundStoreCertificateLabels => new LateBoundStoreCertificateLabels(),
  },
  {
    provide: BUSINESS_ACTIVITY_DIRECTORY,
    useFactory: (): LateBoundBusinessActivityDirectory => new LateBoundBusinessActivityDirectory(),
  },
  // The same late-bound object answers the activity labels (business activities v2 phase 3).
  {
    provide: BUSINESS_ACTIVITY_LABELS,
    inject: [BUSINESS_ACTIVITY_DIRECTORY],
    useFactory: (
      directory: LateBoundBusinessActivityDirectory,
    ): LateBoundBusinessActivityDirectory => directory,
  },
  // ... and the review checklists (business activities v2 phase 5).
  {
    provide: BUSINESS_ACTIVITY_CHECKLISTS,
    inject: [BUSINESS_ACTIVITY_DIRECTORY],
    useFactory: (
      directory: LateBoundBusinessActivityDirectory,
    ): LateBoundBusinessActivityDirectory => directory,
  },
  {
    provide: SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerActivityChangeRequestRepository =>
      new PrismaSellerActivityChangeRequestRepository(prisma),
  },
  {
    provide: SERVICE_AREA_SET_LOCK,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ServiceAreaSetLock => new PrismaServiceAreaSetLock(prisma),
  },
  {
    provide: SERVICE_AREA_RULES,
    inject: [MarketRegistry, LiveCourierSwitches],
    useFactory: (markets: MarketRegistry, couriers: LiveCourierSwitches): ServiceAreaRuleSource =>
      new MarketConfigServiceAreaRules(markets, couriers),
  },
  {
    provide: SERVICE_AREA_OUTLINE_BUILDER,
    inject: [PostalAreaOutlines],
    useFactory: (outlines: PostalAreaOutlines): ServiceAreaOutlineBuilder => outlines,
  },
  {
    provide: AREA_SELLER_COUNTS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AreaSellerCounts => new PrismaAreaSellerCounts(prisma),
  },
  {
    provide: SELLER_AREA_STAMPS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerAreaStamps => new PrismaSellerAreaStamps(prisma),
  },
  {
    provide: SERVICE_AREA_NAMES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ServiceAreaNamesRepository =>
      new PrismaServiceAreaNamesRepository(prisma),
  },
  {
    provide: AREA_NAME_SOURCE,
    inject: [UNIT_OF_WORK, SERVICE_AREA_NAMES_REPOSITORY, CLOCK],
    useFactory: (
      unitOfWork: UnitOfWork,
      repository: ServiceAreaNamesRepository,
      clock: Clock,
    ): AreaNameSource => new CachedAreaNameSource(unitOfWork, repository, clock),
  },
  {
    provide: BLOG_ACCESS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BlogAccessRepository =>
      new PrismaBlogAccessRepository(prisma),
  },
  {
    provide: CATEGORY_PROPOSALS_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryProposalsSettingRepository =>
      new PrismaCategoryProposalsSettingRepository(prisma),
  },
  {
    provide: ORDER_ALERTS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OrderAlertsRepository =>
      new PrismaOrderAlertsRepository(prisma),
  },
  {
    provide: STORE_HOURS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StoreHoursRepository =>
      new PrismaStoreHoursRepository(prisma),
  },
  {
    provide: STORE_HOURS_LIMITS_POLICY,
    inject: [MarketRegistry, SETTINGS_FACADE],
    useFactory: (markets: MarketRegistry, settings: SettingsFacade): StoreHoursLimitsPolicy =>
      new SettingsStoreHoursLimits(markets, settings),
  },
  {
    provide: REVIEW_ANSWER_POLICY,
    inject: [MarketRegistry, SETTINGS_FACADE],
    useFactory: (markets: MarketRegistry, settings: SettingsFacade): ReviewAnswerPolicy =>
      new SettingsReviewAnswerPolicy(markets, settings),
  },
  { provide: STORE_OPEN_ORDERS, useFactory: () => new LateBoundStoreOpenOrders() },
  { provide: LATER_ORDER_METHODS, useFactory: () => new LateBoundLaterOrderMethods() },
  {
    // The Market's business hours and acceptance minutes of the admin Settings (ADR-0064).
    provide: MARKET_HOURS_SOURCE,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): MarketHoursSource => new SettingsMarketHours(settings),
  },
  {
    provide: TAX_CONTROLS,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): TaxControls => ({
      differenceDays: (context) => settings.taxDifferenceDays(context),
      secondAdmin: (context) => settings.taxSecondAdmin(context),
    }),
  },
  {
    // The Market's Order alerts of the admin Settings (panel sound phase 1).
    provide: PLATFORM_ORDER_ALERTS,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): PlatformOrderAlertsSource =>
      new SettingsPlatformOrderAlerts(settings),
  },
  {
    provide: AI_ACCESS_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AiAccessSettingRepository =>
      new PrismaAiAccessSettingRepository(prisma),
  },
  {
    provide: OFFER_REVIEW_FLAGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferReviewFlagsRepository =>
      new PrismaOfferReviewFlagsRepository(prisma),
  },
  {
    provide: BUSINESS_MATCH_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BusinessMatchReader =>
      new PrismaBusinessMatchReader(prisma),
  },
  {
    provide: SELLING_FACTS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellingFactsRepository =>
      new PrismaSellingFactsRepository(prisma),
  },
  {
    provide: PUBLISHED_STORE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PublishedStoreRepository =>
      new PrismaPublishedStoreRepository(prisma),
  },
  {
    provide: STORE_PROFILE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StoreProfileRepository =>
      new PrismaStoreProfileRepository(prisma),
  },
  {
    provide: SELLER_MAP_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerMapReader => new PrismaSellerMapReader(prisma),
  },
  {
    provide: ADMIN_STORE_NAMES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminStoreNamesReader =>
      new PrismaAdminStoreNamesReader(prisma),
  },
  {
    provide: MINIMUM_ORDER_POLICY,
    inject: [MarketRegistry, PrismaService, UNIT_OF_WORK, CLOCK],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ): MinimumOrderPolicy =>
      new StoredMinimumOrderPolicy(markets, minimumOrderLimitRepository(prisma), unitOfWork, clock),
  },
  {
    provide: MINIMUM_ORDER_LIMIT_ADMIN,
    inject: [
      MarketRegistry,
      PrismaService,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      STEP_UP_CONSUMER,
      AUDIT_WRITER,
      IDENTITY_FACADE,
    ],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      stepUp: StepUpProofConsumer,
      audit: AuditWriter,
      identity: IdentityFacade,
    ): MinimumOrderLimitDependencies => {
      const currency = (market: MarketContext) => markets.get(market.marketId).defaultCurrency;
      return {
        unitOfWork,
        clock,
        ids,
        stepUp,
        repository: minimumOrderLimitRepository(prisma),
        definitions: MINIMUM_ORDER_LIMITS,
        fileAmount: (market) => minimumOrderMaxOfFile(markets, market),
        currency,
        stepUpActions: {
          change: SELLERS_MINIMUM_ORDER_LIMIT_CHANGE_STEP_UP,
          cancel: SELLERS_MINIMUM_ORDER_LIMIT_CANCEL_STEP_UP,
        },
        record: (context, decision) =>
          audit.record(context, minimumOrderLimitEntry(decision, currency(context.market))),
        namesOf: limitAdminNames(identity),
      };
    },
  },
  {
    provide: SELLER_ACCESS_DECIDER,
    inject: [SELLER_ACCESS_CONTRACT],
    useFactory: (identity: SellerAccessContract): SellerAccessDecider =>
      new IdentitySellerAccessDecider(identity),
  },
  {
    provide: SELLER_HEALTH_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerHealthStore => new PrismaSellerHealthStore(prisma),
  },
  {
    provide: SELLER_HEALTH_REQUEST_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerHealthRequestStore =>
      new PrismaSellerHealthRequestStore(prisma),
  },
  {
    provide: SELLER_HEALTH_ROSTER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerHealthRoster => new PrismaSellerHealthRoster(prisma),
  },
  {
    // The editable Market settings (ADM-06) replace this default in a later package.
    provide: SELLER_HEALTH_POLICY,
    useFactory: (): SellerHealthPolicy => new DefaultSellerHealthPolicy(),
  },
  {
    // The feeds sit in modules that import sellers; SellerHealthModule binds them at start.
    provide: SELLER_HEALTH_SIGNALS,
    useFactory: (): SellerHealthSignals => new LateBoundSellerHealthSignals(),
  },
  // "Scan existing content" (blocked words phase 6): this module's source.
  prismaStoreNameScanSourceProvider,
];
