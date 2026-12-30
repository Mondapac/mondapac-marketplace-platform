import { Module, type FactoryProvider } from '@nestjs/common';
import { CountSellerCertificateReviews } from './application/use-cases/count-seller-certificate-reviews.use-case';
import {
  CERTIFICATES_ENDING_READER,
  type CertificatesEndingReader,
} from './application/ports/certificates-ending.reader';
import { ListCertificatesEnding } from './application/use-cases/list-certificates-ending.use-case';
import { CountExpiringCertificates } from './application/use-cases/count-expiring-certificates.use-case';
import { CountProductCertificateReviews } from './application/use-cases/count-product-certificate-reviews.use-case';
import {
  CERTIFICATION_WORK_QUEUE_COUNT_READER,
  type CertificationWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { CertificationWorkQueueFacadeImplementation } from './presentation/certification-work-queue.facade';
import { CERTIFICATION_WORK_QUEUE_FACADE } from './contracts/certification-work-queue.facade';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { registerPermissions, registerStepUpActions } from '../../platform/authz';
import { CERTIFICATION_STEP_UP_ACTIONS } from './contracts/step-up';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerEvents } from '../../platform/events/event-catalogue';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { MARKET_LOCALES, type MarketLocales } from '../../platform/languages/market-locales';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { IdentityModule } from '../identity';
import { ListsModule, registerLists } from '../lists';
import { CERTIFICATION_LISTS } from './application/saved-filters/list-definitions';
import { SellersModule } from '../sellers';
import {
  APPROVED_SELLER_ZONES,
  type ApprovedSellerZonesReader,
} from '../sellers/contracts/approved-seller-zones.contract';
import {
  CERTIFIED_CATEGORIES_READER,
  CLAIM_FACTS_READER,
  PUBLISHED_TYPES_READER,
  SELLER_ZONES_SOURCE,
} from './application/ports/tokens';
import type { ClaimFactsReader, SellerZonesSource } from './application/ports/claim-facts.ports';
import type { CertifiedCategoriesReader } from './application/ports/certified-categories.reader';
import type { PublishedTypesReader } from './application/ports/published-types.reader';
import { CertifiedCategories } from './application/use-cases/certified-categories.use-case';
import { CertificationTypesSystem } from './application/use-cases/certification-types-system.use-case';
import { CertificationTypes } from './application/use-cases/certification-types.use-case';
import { EvaluateClaimsSystem } from './application/use-cases/evaluate-claims-system.use-case';
import { EvaluateClaims } from './application/use-cases/evaluate-claims.use-case';
import { ClaimTermList } from './application/use-cases/claim-term-list.use-case';
import { MatchClaimTermsSystem } from './application/use-cases/match-claim-terms-system.use-case';
import { MatchClaimTerms } from './application/use-cases/match-claim-terms.use-case';
import { MatchCandidateClaimTerms } from './application/use-cases/match-candidate-claim-terms.use-case';
import { MatchCandidateClaimTermsSystem } from './application/use-cases/match-candidate-claim-terms-system.use-case';
import { ClaimTermLocales } from './application/use-cases/claim-term-locales.use-case';
import { ClaimTermLocalesSystem } from './application/use-cases/claim-term-locales-system.use-case';
import { CERTIFICATION_FACADE } from './contracts/certification.facade';
import { isUsableZone } from './domain/validity';
import { manufacturerBasisEnabledIn } from './infrastructure/market-config-expiry-policy';
import { claimFactsReaderProvider } from './infrastructure/claim-facts-reader.provider';
import { certifiedCategoriesReaderProvider } from './infrastructure/certified-categories-reader.provider';
import { publishedTypesReaderProvider } from './infrastructure/published-types-reader.provider';
import { SellersZonesSource } from './infrastructure/sellers-zones.source';
import { CertificationFacadeImplementation } from './presentation/certification.facade';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import {
  CERTIFICATION_TYPE_REPOSITORY,
  type CertificationTypeRepository,
} from './application/ports/certification-type.repository';
import { loadBadgeArtworkKeys } from './infrastructure/badge-artwork-keys';
import { CERTIFICATION_TYPE_SEED, type CertificationTypeSeed } from './application/ports/type-seed';
import { SeedCertificationTypes } from './application/use-cases/seed-certification-types.use-case';
import { SeedCertificationIssuers } from './application/use-cases/seed-certification-issuers.use-case';
import { issuerSeedProviders } from './infrastructure/issuer-seed-providers';
import { certificationTypeRepositoryProvider } from './infrastructure/certification-type-repository.provider';
import { CheckedInTypeSeed } from './infrastructure/seed/checked-in-type-seed';
import { CERTIFICATION_PERMISSIONS } from './contracts/permissions';
import { CERTIFICATION_AUDIT_ACTIONS } from './domain/audit';
import { CERTIFICATION_EVENTS } from './domain/events';
import { SellerCertificateOverview } from './application/use-cases/seller-certificate-overview.use-case';
import { SellerValidCertificateTypes } from './application/use-cases/seller-valid-certificate-types.use-case';
import { SellerValidCertificateTypesSystem } from './application/use-cases/seller-valid-certificate-types-system.use-case';
import { AddTypeLanguageSystem } from './application/use-cases/add-type-language-system.use-case';
import { SellersOfIssuerSystem } from './application/use-cases/sellers-of-issuer-system.use-case';
import {
  CERTIFICATION_REGISTRY_REPOSITORY,
  type CertificationRegistryRepository,
} from './application/ports/registry.repository';
import { SendDecisionMail } from './application/use-cases/send-decision-mail.use-case';
import { reviewProviders } from './infrastructure/review-providers';
import { AdminCertificateReviewController } from './presentation/admin-certificate-review.controller';
import { decisionMailSubscriptions } from './presentation/subscribers/decision-mail.subscriptions';
import { SendIssuerRequestMail } from './application/use-cases/send-issuer-request-mail.use-case';
import { issuerRequestProviders } from './infrastructure/issuer-request-providers';
import { AdminIssuerRequestController } from './presentation/admin-issuer-request.controller';
import { OwnIssuerRequestController } from './presentation/own-issuer-request.controller';
import { issuerRequestMailSubscriptions } from './presentation/subscribers/issuer-request-mail.subscriptions';
import { sellerCertificateProviders } from './infrastructure/seller-certificate-providers';
import { OwnCertificateController } from './presentation/own-certificate.controller';
import { seedCertificationTypesJob } from './presentation/jobs/seed-certification-types.job';
import { ExpireSellerCertificates } from './application/use-cases/expire-seller-certificates.use-case';
import { ExpireProductCertificates } from './application/use-cases/expire-product-certificates.use-case';
import { SendExpiryMail } from './application/use-cases/send-expiry-mail.use-case';
import { expiryProviders } from './infrastructure/expiry-providers';
import { sweepOrphanDocumentFilesJob } from './presentation/jobs/sweep-orphan-document-files.job';
import { SweepOrphanDocumentFiles } from './application/use-cases/sweep-orphan-document-files.use-case';
import { expiryAndWarningsJob } from './presentation/jobs/expiry-and-warnings.job';
import { expiryMailSubscriptions } from './presentation/subscribers/expiry-mail.subscriptions';
import { PurgeSellerCertificates } from './application/use-cases/purge-seller-certificates.use-case';
import { sellerPurgeProviders } from './infrastructure/seller-purge-providers';
import { sellerFilePurgedSubscriptions } from './presentation/subscribers/seller-file-purged.subscriptions';
import { CERTIFICATION_SELLER_DRAFTS_FACADE } from './contracts/certification-seller-drafts.facade';
import { SendDerecognitionMail } from './application/use-cases/send-derecognition-mail.use-case';
import { registryProviders } from './infrastructure/registry-providers';
import { claimPolicyProviders } from './infrastructure/claim-policy-providers';
import { categoryRetirementProviders } from './infrastructure/category-retirement-providers';
import { fixedListProviders } from './infrastructure/fixed-list-providers';
import { CERTIFICATION_FIXED_LISTS } from './contracts/certification-fixed-lists';
import { AssertCategoriesRetirable } from './application/use-cases/assert-categories-retirable.use-case';
import { AssertCategoriesRetirableSystem } from './application/use-cases/assert-categories-retirable-system.use-case';
import { PlatformCategoriesRetired } from './application/use-cases/platform-categories-retired.use-case';
import { productCertificationProviders } from './infrastructure/product-certification-providers';
import { AdminClaimPolicyController } from './presentation/admin-claim-policy.controller';
import { AdminProductCertificateController } from './presentation/admin-product-certificate.controller';
import { AdminCertificationTypeController } from './presentation/admin-certification-type.controller';
import { AdminTypeApprovalRuleController } from './presentation/admin-type-approval-rule.controller';
import { AdminIssuerRegistryController } from './presentation/admin-issuer-registry.controller';
import { derecognitionMailSubscriptions } from './presentation/subscribers/derecognition-mail.subscriptions';

/** The use cases that only read the published types: the gate and the reader. */
const readerUseCases = [
  CertificationTypes,
  CertificationTypesSystem,
  ClaimTermList,
  MatchClaimTerms,
  MatchClaimTermsSystem,
  ClaimTermLocales,
  ClaimTermLocalesSystem,
].map((type): FactoryProvider => ({
  provide: type,
  inject: [USE_CASE_GATE, PUBLISHED_TYPES_READER],
  useFactory: (gate: UseCaseGate, reader: PublishedTypesReader) => new type(gate, reader),
}));

/** The candidate-terms match (request X-1) and its pair: the gate and the Market's locales. */
const candidateMatchUseCases = [MatchCandidateClaimTerms, MatchCandidateClaimTermsSystem].map(
  (type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, MARKET_LOCALES],
    useFactory: (gate: UseCaseGate, locales: MarketLocales) =>
      new type(gate, (market: MarketContext) => locales.writable(market)),
  }),
);

/**
 * `evaluateClaims` and its pair: the gate, the claim facts, the seller zones, the clock and the
 * Market's configured zone (manufacturer expiry, design 2.4 rule 3; an unusable zone is none).
 */
const evaluateUseCases = [EvaluateClaims, EvaluateClaimsSystem].map((type): FactoryProvider => ({
  provide: type,
  inject: [USE_CASE_GATE, CLAIM_FACTS_READER, SELLER_ZONES_SOURCE, CLOCK, MarketRegistry],
  useFactory: (
    gate: UseCaseGate,
    facts: ClaimFactsReader,
    zones: SellerZonesSource,
    clock: Clock,
    markets: MarketRegistry,
  ) =>
    new type(
      gate,
      facts,
      zones,
      clock,
      (context) => {
        const zone = markets.get(context.market.marketId).timezone;
        return isUsableZone(zone) ? zone : null;
      },
      (context) => manufacturerBasisEnabledIn(markets, context.market.marketId),
    ),
}));

/**
 * The valid-types pair (multi-culture package 3a; ADR-0048 M1): the claim facts and the seller
 * zones `evaluateClaims` reads, and the clock, so both answer by `sellerCertificateValidAt`.
 */
const validTypesUseCases = [SellerValidCertificateTypes, SellerValidCertificateTypesSystem].map(
  (type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, CLAIM_FACTS_READER, SELLER_ZONES_SOURCE, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      facts: ClaimFactsReader,
      zones: SellerZonesSource,
      clock: Clock,
    ) => new type(gate, { facts, zones, clock }),
  }),
);

/**
 * The certification bounded context (docs/design/domain/certification.md; ADR-0013), filled
 * slice by slice. Today it binds the read side of the facade: the published types reader (each
 * call in a read-only unit of its own) behind `matchClaimTerms` and `certificationTypes`, and
 * `evaluateClaims` over the claim-facts reader on the module's own raw read port (ADR-0030):
 * the seller basis, the policy rows and the type default, and the manufacturer basis (slices 13
 * and 14: approved manufacturer certificates through S3, only where the Market switch is on).
 */
@Module({
  imports: [PersistenceModule, SellersModule, IdentityModule, ListsModule],
  controllers: [
    OwnCertificateController,
    AdminCertificateReviewController,
    OwnIssuerRequestController,
    AdminIssuerRequestController,
    AdminCertificationTypeController,
    AdminTypeApprovalRuleController,
    AdminIssuerRegistryController,
    AdminClaimPolicyController,
    AdminProductCertificateController,
  ],
  providers: [
    ...[CountSellerCertificateReviews, CountProductCertificateReviews].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CERTIFICATION_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CertificationWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: CountExpiringCertificates,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CERTIFICATION_WORK_QUEUE_COUNT_READER, MarketRegistry],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CertificationWorkQueueCountReader,
        markets: MarketRegistry,
      ) =>
        new CountExpiringCertificates(gate, {
          unitOfWork,
          counts,
          zoneOf: (market) => markets.get(market.marketId).timezone,
        }),
    },
    {
      provide: ListCertificatesEnding,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CERTIFICATES_ENDING_READER, MarketRegistry],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CertificatesEndingReader,
        markets: MarketRegistry,
      ) =>
        new ListCertificatesEnding(gate, {
          unitOfWork,
          counts,
          zoneOf: (market) => markets.get(market.marketId).timezone,
        }),
    },
    {
      provide: CERTIFICATION_WORK_QUEUE_FACADE,
      inject: [
        CountSellerCertificateReviews,
        CountProductCertificateReviews,
        CountExpiringCertificates,
        ListCertificatesEnding,
      ],
      useFactory: (
        sellerCertificates: CountSellerCertificateReviews,
        productCertificates: CountProductCertificateReviews,
        expiringCertificates: CountExpiringCertificates,
        certificatesEnding: ListCertificatesEnding,
      ) =>
        new CertificationWorkQueueFacadeImplementation(
          sellerCertificates,
          productCertificates,
          expiringCertificates,
          certificatesEnding,
        ),
    },
    PersistenceModule.outboxWriterFor('certification'),
    registerEvents('certification', CERTIFICATION_EVENTS),
    registerPermissions('certification', CERTIFICATION_PERMISSIONS),
    registerStepUpActions('certification', CERTIFICATION_STEP_UP_ACTIONS),
    registerLists('certification', CERTIFICATION_LISTS),
    PersistenceModule.auditWriterFor('certification'),
    registerAuditActions('certification', CERTIFICATION_AUDIT_ACTIONS),
    registerSubscriptionsFrom(
      'certification',
      [
        SendDecisionMail,
        SendIssuerRequestMail,
        SendExpiryMail,
        SendDerecognitionMail,
        PurgeSellerCertificates,
      ],
      (
        mail: SendDecisionMail,
        issuerRequestMail: SendIssuerRequestMail,
        expiryMail: SendExpiryMail,
        derecognitionMail: SendDerecognitionMail,
        purge: PurgeSellerCertificates,
      ) => [
        ...decisionMailSubscriptions(mail),
        ...issuerRequestMailSubscriptions(issuerRequestMail),
        ...expiryMailSubscriptions(expiryMail),
        ...derecognitionMailSubscriptions(derecognitionMail),
        ...sellerFilePurgedSubscriptions(purge),
      ],
    ),
    ...sellerCertificateProviders,
    ...reviewProviders,
    ...issuerRequestProviders,
    ...expiryProviders,
    ...registryProviders,
    ...claimPolicyProviders,
    ...categoryRetirementProviders,
    ...fixedListProviders,
    ...productCertificationProviders,
    ...sellerPurgeProviders,
    PersistenceModule.rawReadFor('certification'),
    publishedTypesReaderProvider,
    certifiedCategoriesReaderProvider,
    {
      provide: CertifiedCategories,
      inject: [USE_CASE_GATE, CERTIFIED_CATEGORIES_READER],
      useFactory: (gate: UseCaseGate, reader: CertifiedCategoriesReader) =>
        new CertifiedCategories(gate, reader),
    },
    claimFactsReaderProvider,
    {
      provide: SELLER_ZONES_SOURCE,
      inject: [APPROVED_SELLER_ZONES],
      useFactory: (reader: ApprovedSellerZonesReader) => new SellersZonesSource(reader),
    },
    certificationTypeRepositoryProvider,
    {
      provide: CERTIFICATION_TYPE_SEED,
      useFactory: (): CertificationTypeSeed => new CheckedInTypeSeed(),
    },
    {
      provide: SeedCertificationTypes,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CERTIFICATION_TYPE_REPOSITORY,
        CERTIFICATION_TYPE_SEED,
        MARKET_LOCALES,
        CLOCK,
        ID_GENERATOR,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        types: CertificationTypeRepository,
        seed: CertificationTypeSeed,
        locales: MarketLocales,
        clock: Clock,
        ids: IdGenerator,
      ) =>
        new SeedCertificationTypes(gate, {
          unitOfWork,
          types,
          seed,
          supportedLocales: (market: MarketContext) => locales.published(market),
          writableLocales: (market: MarketContext) => locales.writable(market),
          badgeArtworkKeys: loadBadgeArtworkKeys(),
          clock,
          ids,
        }),
    },
    ...issuerSeedProviders,
    registerJobsFrom(
      'certification',
      [
        SeedCertificationTypes,
        SeedCertificationIssuers,
        ExpireSellerCertificates,
        ExpireProductCertificates,
        SweepOrphanDocumentFiles,
      ],
      (
        seed: SeedCertificationTypes,
        seedIssuers: SeedCertificationIssuers,
        expire: ExpireSellerCertificates,
        expireProducts: ExpireProductCertificates,
        sweepFiles: SweepOrphanDocumentFiles,
      ) => [
        seedCertificationTypesJob(seed, seedIssuers),
        expiryAndWarningsJob(expire, expireProducts),
        sweepOrphanDocumentFilesJob(sweepFiles),
      ],
    ),
    ...readerUseCases,
    ...candidateMatchUseCases,
    ...evaluateUseCases,
    ...validTypesUseCases,
    {
      provide: SellersOfIssuerSystem,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CERTIFICATION_REGISTRY_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        registry: CertificationRegistryRepository,
      ) => new SellersOfIssuerSystem(gate, { unitOfWork, registry }),
    },
    {
      provide: CERTIFICATION_FACADE,
      inject: [
        EvaluateClaims,
        EvaluateClaimsSystem,
        ClaimTermList,
        MatchClaimTerms,
        MatchClaimTermsSystem,
        MatchCandidateClaimTerms,
        MatchCandidateClaimTermsSystem,
        ClaimTermLocales,
        ClaimTermLocalesSystem,
        CertificationTypes,
        CertificationTypesSystem,
        SellerCertificateOverview,
        SellerValidCertificateTypes,
        SellerValidCertificateTypesSystem,
        SellersOfIssuerSystem,
        AddTypeLanguageSystem,
        CertifiedCategories,
        AssertCategoriesRetirable,
        AssertCategoriesRetirableSystem,
        PlatformCategoriesRetired,
      ],
      useFactory: (
        evaluateClaims: EvaluateClaims,
        evaluateClaimsSystem: EvaluateClaimsSystem,
        claimTermList: ClaimTermList,
        matchClaimTerms: MatchClaimTerms,
        matchClaimTermsSystem: MatchClaimTermsSystem,
        matchCandidateClaimTerms: MatchCandidateClaimTerms,
        matchCandidateClaimTermsSystem: MatchCandidateClaimTermsSystem,
        claimTermLocales: ClaimTermLocales,
        claimTermLocalesSystem: ClaimTermLocalesSystem,
        certificationTypes: CertificationTypes,
        certificationTypesSystem: CertificationTypesSystem,
        sellerCertificateOverview: SellerCertificateOverview,
        sellerValidCertificateTypes: SellerValidCertificateTypes,
        sellerValidCertificateTypesSystem: SellerValidCertificateTypesSystem,
        sellersOfIssuerSystem: SellersOfIssuerSystem,
        addTypeLanguageSystem: AddTypeLanguageSystem,
        certifiedCategories: CertifiedCategories,
        assertCategoriesRetirable: AssertCategoriesRetirable,
        assertCategoriesRetirableSystem: AssertCategoriesRetirableSystem,
        platformCategoriesRetired: PlatformCategoriesRetired,
      ) =>
        new CertificationFacadeImplementation({
          evaluateClaims,
          evaluateClaimsSystem,
          claimTermList,
          matchClaimTerms,
          matchClaimTermsSystem,
          matchCandidateClaimTerms,
          matchCandidateClaimTermsSystem,
          claimTermLocales,
          claimTermLocalesSystem,
          certificationTypes,
          certificationTypesSystem,
          sellerCertificateOverview,
          sellerValidCertificateTypes,
          sellerValidCertificateTypesSystem,
          sellersOfIssuerSystem,
          addTypeLanguageSystem,
          certifiedCategories,
          assertCategoriesRetirable,
          assertCategoriesRetirableSystem,
          platformCategoriesRetired,
        }),
    },
  ],
  exports: [
    CERTIFICATION_WORK_QUEUE_FACADE,
    CERTIFICATION_FACADE,
    CERTIFICATION_FIXED_LISTS,
    CERTIFICATION_SELLER_DRAFTS_FACADE,
  ],
})
export class CertificationModule {}
