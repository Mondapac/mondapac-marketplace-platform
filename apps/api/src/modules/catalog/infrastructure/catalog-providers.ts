import type { Provider } from '@nestjs/common';
import { PrismaCatalogWorkQueueCountReader } from './prisma-work-queue-count.reader';
import { CATALOG_FIXED_LISTS } from '../contracts/catalog-fixed-lists';
import type { FixedListCoverageSource } from '../../../platform/languages/fixed-list-coverage';
import { prismaOfferDescriptionScanSourceProvider } from './prisma-blocked-content-scan';
import { PrismaCatalogFixedLists } from './prisma-catalog-fixed-lists';
import {
  CATALOG_WORK_QUEUE_COUNT_READER,
  type CatalogWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import {
  CATEGORY_PROPOSAL_CAPABILITY,
  CATEGORY_PROPOSAL_POLICY,
  type CategoryProposalCapability,
  type CategoryProposalPolicy,
} from '../application/ports/category-proposal-capability';
import {
  SELLER_CATEGORY_STORE,
  type SellerCategoryStore,
} from '../application/ports/seller-category.store';
import { PrismaSellerCategoryStore } from './prisma-seller-category.store';
import { SellersCategoryProposalCapability } from './sellers-category-proposal-capability';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  PRODUCT_REPOSITORY,
  type ProductRepository,
} from '../application/ports/product.repository';
import { CATEGORY_SEED, type CategorySeed } from '../application/ports/category-seed';
import {
  PLATFORM_CATEGORY_REPOSITORY,
  type PlatformCategoryRepository,
} from '../application/ports/platform-category.repository';
import {
  ATTRIBUTE_REPOSITORY,
  type AttributeRepository,
} from '../application/ports/attribute.repository';
import { ATTRIBUTE_SEED, type AttributeSeed } from '../application/ports/attribute-seed';
import {
  NAMES_ONCE_GIVEN,
  STARTING_NAMES_SOURCE,
  type NamesOnceGiven,
  type StartingNamesSource,
} from '../application/ports/starting-names';
import { PrismaNamesOnceGiven } from './prisma-names-once-given';
import { FileStartingNamesSource } from './seed/file-starting-names';
import {
  CATALOG_MARKET_POLICY,
  type CatalogMarketPolicy,
} from '../application/ports/catalog-market-policy';
import { RATE_COUNTER_KEYS, type RateCounterKeys } from '../application/ports/rate-counter-keys';
import { RATE_COUNTER_WINDOWS } from '../application/ports/rate-counter-windows';
import {
  PRODUCT_REVISION_REPOSITORY,
  type ProductRevisionRepository,
} from '../application/ports/product-revision.repository';
import {
  RATE_COUNTER_REPOSITORY,
  type RateCounterRepository,
} from '../application/ports/rate-counter.repository';
import {
  WORKING_COPY_REPOSITORY,
  type WorkingCopyRepository,
  type WorkingCopyRemover,
} from '../application/ports/working-copy.repository';
import { CLAIM_TEXT_MATCHER, type ClaimTextMatcher } from '../application/ports/claim-text-matcher';
import { cultureMembersProvider } from './sellers-culture-members';
import {
  SELLER_CERTIFICATE_TYPES,
  SELLER_MEMBER_CULTURES,
  type SellerCertificateTypes,
  type SellerMemberCultures,
} from '../application/ports/culture-visibility-sources';
import {
  CertificationSellerCertificateTypes,
  SellersMemberCultures,
} from './culture-visibility-sources';
import { CERTIFICATE_WORDS, type CertificateWords } from '../application/ports/certificate-words';
import {
  STARTING_NAME_FLAGS,
  type StartingNameFlags,
} from '../application/ports/starting-name-flags';
import { CLAIM_TERM_LOCALES, type ClaimTermLocales } from '../application/ports/claim-term-locales';
import {
  ATTRIBUTE_DEFINITION_STORE,
  type AttributeDefinitionStore,
} from '../application/ports/attribute-definition.store';
import { FEATURE_SET_STORE, type FeatureSetStore } from '../application/ports/feature-set.store';
import { CertificationCertificateWords } from './certification-certificate-words';
import { LanguagesStartingNameFlags } from './languages-starting-name-flags';
import { CertificationClaimTermLocales } from './certification-claim-term-locales';
import { CertificationCategoryRetirement } from './certification-category-retirement';
import {
  CATEGORY_RETIREMENT_CHECK,
  type CategoryRetirementCheck,
} from '../application/ports/category-retirement-check';
import { PrismaAttributeDefinitionStore } from './prisma-attribute-definition.store';
import { PrismaFeatureSetStore } from './prisma-feature-set.store';
import {
  CATEGORY_ATTRIBUTE_LINK_STORE,
  type CategoryAttributeLinkStore,
} from '../application/ports/category-attribute-link.store';
import { PrismaCategoryAttributeLinkStore } from './prisma-category-attribute-link.store';
import { PrismaAttributeRelaxationStore } from './prisma-attribute-relaxation.store';
import { PrismaAttributeValueSuggestionStore } from './prisma-attribute-value-suggestion.store';
import { PrismaTopicSuggestionStore } from './prisma-topic-suggestion.store';
import {
  TOPIC_SUGGESTION_STORE,
  type TopicSuggestionStore,
} from '../application/ports/topic-suggestion.store';
import {
  ATTRIBUTE_VALUE_SUGGESTION_STORE,
  type AttributeValueSuggestionStore,
} from '../application/ports/attribute-value-suggestion.store';
import {
  VARIANT_REQUEST_STORE,
  type VariantRequestStore,
} from '../application/ports/variant-request.store';
import { PrismaVariantRequestStore } from './prisma-variant-request.store';
import {
  ATTRIBUTE_RELAXATION_STORE,
  type AttributeRelaxationStore,
} from '../application/ports/attribute-relaxation.store';
import { OFFER_REPOSITORY, type OfferRepository } from '../application/ports/offer.repository';
import { OWN_OFFER_FINDER } from '../application/ports/own-offer-finder';
import { CLAIM_EVALUATOR, type ClaimEvaluator } from '../application/ports/claim-evaluator';
import {
  CATEGORY_PATHS_READER,
  type CategoryPathsReader,
} from '../application/ports/category-paths.reader';
import { CertificationClaimEvaluator } from './certification-claim-evaluator';
import { PrismaCategoryPathsReader } from './prisma-category-paths.reader';
import { OFFER_NAMES_READER, type OfferNamesReader } from '../application/ports/offer-names.reader';
import {
  OFFER_SEARCH_FACTS_READER,
  type OfferSearchFactsReader,
} from '../application/ports/offer-search-facts.reader';
import {
  OFFER_SELL_UNITS_READER,
  type OfferSellUnitsReader,
} from '../application/ports/offer-sell-units.reader';
import {
  SELLER_DRAFTING_READER,
  type SellerDraftingReader,
} from '../application/ports/seller-drafting.reader';
import { SellersSellerDraftingReader } from './sellers-seller-drafting.reader';
import {
  ALLOWED_PRODUCT_TYPES_READER,
  type AllowedProductTypesReader,
} from '../application/ports/allowed-product-types.reader';
import {
  SELLER_ELIGIBILITY_READER,
  SELLER_ELIGIBILITY_STATUS_READER,
  type SellerEligibilityReader,
  type SellerEligibilityStatusReader,
} from '../application/ports/seller-eligibility.reader';
import {
  SELLER_NAMES_READER,
  type SellerNamesReader,
} from '../application/ports/seller-names.reader';
import { MEMBERSHIPS_FACADE, type MembershipsFacade } from '../../memberships';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  PHOTO_STUDIO_ENTITLEMENTS,
  type PhotoStudioEntitlements,
} from '../application/ports/photo-studio-entitlements';
import { MembershipsPhotoStudioEntitlements } from './memberships-photo-studio-entitlements';
import { SellersSellerNamesReader } from './sellers-seller-names.reader';
import { STORE_NAME_SEARCH, type StoreNameSearch } from '../application/ports/store-name-search';
import { SellersStoreNameSearch } from './sellers-store-name-search';
import { SellersAllowedProductTypesReader } from './sellers-allowed-product-types.reader';
import { SellersSellerEligibilityReader } from './sellers-seller-eligibility.reader';
import { SellersSellerActivityReader } from './sellers-seller-activity.reader';
import {
  SELLER_ACTIVITY_READER,
  type SellerActivityReader,
} from '../application/ports/seller-activity.reader';
import {
  SELLER_REVIEW_ACTIVITIES_READER,
  type SellerReviewActivitiesReader,
} from '../application/ports/seller-review-activities.reader';
import {
  OFFER_REVIEW_CHECKLIST_STORE,
  type OfferReviewChecklistStore,
} from '../application/ports/offer-review-checklist.store';
import { PrismaOfferReviewChecklistStore } from './prisma-offer-review-checklist.store';
import { PrismaOfferRepository } from './prisma-offer.repository';
import { PrismaOwnCatalogReader } from './prisma-own-catalog.reader';
import { PrismaProductTaxCorrectionStore } from './prisma-product-tax-correction.store';
import { PrismaProductTaxAcceptanceStore } from './prisma-product-tax-acceptance.store';
import {
  PRODUCT_TAX_CORRECTION_STORE,
  type ProductTaxCorrectionStore,
} from '../application/ports/product-tax-correction.store';
import {
  PRODUCT_TAX_ACCEPTANCE_STORE,
  type ProductTaxAcceptanceStore,
} from '../application/ports/product-tax-acceptance.store';
import { PrismaAdminProductsReader } from './prisma-admin-products.reader';
import { PrismaAdminVariantsReader } from './prisma-admin-variants.reader';
import { PrismaCustomVariantLabelsReader } from './prisma-custom-variant-labels.reader';
import {
  CUSTOM_VARIANT_LABELS_READER,
  type CustomVariantLabelsReader,
} from '../application/ports/custom-variant-labels.reader';
import { SAVED_FILTER_STORE, type SavedFilterStore } from '../../lists';
import { PrismaSavedFilterRepository } from './prisma-saved-filter.repository';
import { PrismaSellerSavedFilterRepository } from './prisma-seller-saved-filter.repository';
import {
  SELLER_SAVED_FILTER_REPOSITORY,
  type SellerSavedFilterRepository,
} from '../application/ports/seller-saved-filter.repository';
import {
  SAVED_FILTER_REPOSITORY,
  type SavedFilterRepository,
} from '../application/ports/saved-filter.repository';
import {
  ADMIN_PRODUCTS_READER,
  type AdminProductsReader,
} from '../application/ports/admin-products.reader';
import {
  ADMIN_VARIANTS_READER,
  type AdminVariantsReader,
} from '../application/ports/admin-variants.reader';
import {
  PRODUCT_IMAGE_REPOSITORY,
  type ProductImageRepository,
} from '../application/ports/product-image.repository';
import {
  BRAND_IMAGE_PROCESSOR,
  type BrandImageProcessor,
} from '../application/ports/brand-image-processor';
import { BRAND_IMAGE_STORE, type BrandImageStore } from '../application/ports/brand-image.store';
import { IMAGE_PROCESSOR, type ImageProcessor } from '../application/ports/image-processor';
import { PrismaProductImageRepository } from './prisma-product-image.repository';
import {
  PHOTO_STUDIO_REPOSITORY,
  STUDIO_PRIORITY,
  type PhotoStudioRepository,
  type UncheckedPhotoQueue,
} from '../application/ports/photo-studio.repository';
import { CUTOUT_ENGINE, type CutoutEngine } from '../../../platform/images/cutout-engine';
import {
  defaultChildScript,
  LocalCpuCutoutEngine,
} from '../../../platform/images/local-cpu-cutout';
import {
  PHOTO_STUDIO_JOB_STORE,
  PHOTO_STUDIO_RUN_LIMITS,
  type PhotoStudioJobStore,
  type PhotoStudioRunLimits,
} from '../application/ports/photo-studio-job.store';
import { PrismaPhotoStudioRepository } from './prisma-photo-studio.repository';
import { PrismaPhotoMarkReader } from './prisma-photo-mark.reader';
import { PrismaSellerPhotoStudioReader } from './prisma-seller-photo-studio.reader';
import {
  SELLER_PHOTO_STUDIO_READER,
  type SellerPhotoStudioReader,
} from '../application/ports/seller-photo-studio.reader';
import { PHOTO_MARK_READER, type PhotoMarkReader } from '../application/ports/photo-mark.reader';
import { PrismaPhotoStudioJobStore } from './prisma-photo-studio-job.store';
import { SharpImageProcessor } from './sharp-image-processor';
import { csvParser } from '../domain/platform-import/import-file';
import {
  IMPORT_FILE_PARSERS,
  type ImportFileParsers,
} from '../application/ports/import-file-parsers';
import { SHEET_WRITER, type SheetWriter } from '../../../platform/list-export/sheet-writer';
import { ExceljsSheetWriter } from '../../../platform/list-export/exceljs-sheet-writer';
import { xlsxParser } from '../../../platform/xlsx-import/isolated-xlsx-parser';
import { OWN_CATALOG_READER, type OwnCatalogReader } from '../application/ports/own-catalog.reader';
import { PrismaOfferSearchFactsReader } from './prisma-offer-search-facts.reader';
import {
  SEARCH_FILTER_READER,
  type SearchFilterReader,
} from '../application/ports/search-filter.reader';
import { PrismaSearchFilterReader } from './prisma-search-filter.reader';
import {
  SELL_UNIT_LABELS_READER,
  type SellUnitLabelsReader,
} from '../application/ports/sell-unit-labels.reader';
import {
  ACTIVE_OFFER_COUNTS_READER,
  type ActiveOfferCountsReader,
} from '../application/ports/active-offer-counts.reader';
import { PrismaActiveOfferCountsReader } from './prisma-active-offer-counts.reader';
import {
  OFFER_TAX_CATEGORIES_READER,
  type OfferTaxCategoriesReader,
} from '../application/ports/offer-tax-categories.reader';
import { PrismaOfferTaxCategoriesReader } from './prisma-offer-tax-categories.reader';
import {
  OFFER_SHIPPING_SAFETY_READER,
  type OfferShippingSafetyReader,
} from '../application/ports/offer-shipping-safety.reader';
import { PrismaOfferShippingSafetyReader } from './prisma-offer-shipping-safety.reader';
import {
  COMMISSION_OFFERS_READER,
  type CommissionOffersReader,
} from '../application/ports/commission-offers.reader';
import { PrismaCommissionOffersReader } from './prisma-commission-offers.reader';
import { PrismaOfferPrimaryCategoriesReader } from './prisma-offer-primary-categories.reader';
import { PrismaPlatformProductSearchReader } from './prisma-platform-product-search.reader';
import {
  PLATFORM_PRODUCT_SEARCH_READER,
  type PlatformProductSearchReader,
} from '../application/ports/platform-product-search.reader';
import {
  OFFER_PRIMARY_CATEGORIES_READER,
  type OfferPrimaryCategoriesReader,
} from '../application/ports/offer-primary-categories.reader';
import {
  PENDING_PRODUCT_REVISIONS_READER,
  type PendingProductRevisionsReader,
} from '../application/ports/pending-product-revisions.reader';
import { PrismaPendingProductRevisionsReader } from './prisma-pending-product-revisions.reader';
import {
  SELLER_PRODUCT_OWNERS_READER,
  type SellerProductOwnersReader,
} from '../application/ports/seller-product-owners.reader';
import {
  SELLERS_WITH_PRODUCTS_READER,
  type SellersWithProductsReader,
} from '../application/ports/sellers-with-products.reader';
import {
  PRODUCT_GROUPS_READER,
  type ProductGroupsReader,
} from '../application/ports/product-groups.reader';
import {
  PRODUCT_LINKING_READER,
  type ProductLinkingReader,
} from '../application/ports/product-linking.reader';
import {
  PUBLISHED_PRODUCT_CARDS_READER,
  type PublishedProductCardsReader,
} from '../application/ports/published-product-cards.reader';
import { PrismaPublishedProductCardsReader } from './prisma-published-product-cards.reader';
import { PrismaProductGroupsReader } from './prisma-product-groups.reader';
import { PrismaProductLinkingReader } from './prisma-product-linking.reader';
import { PrismaSellerProductOwnersReader } from './prisma-seller-product-owners.reader';
import {
  SELLER_DRAFTS_READER,
  type SellerDraftsReader,
} from '../application/ports/seller-drafts.reader';
import { SELLER_OFFER_TEXTS, type SellerOfferTexts } from '../application/ports/seller-offer-texts';
import { PrismaSellerDraftsReader } from './prisma-seller-drafts.reader';
import { PrismaSellerOfferTexts } from './prisma-seller-offer-texts';
import { PrismaSellersWithProductsReader } from './prisma-sellers-with-products.reader';
import {
  CATEGORY_TREE_READER,
  type CategoryTreeReader,
} from '../application/ports/category-tree.reader';
import { PrismaCategoryTreeReader } from './prisma-category-tree.reader';
import {
  PUBLIC_CATEGORY_READER,
  type PublicCategoryReader,
} from '../application/ports/public-category.reader';
import { PrismaPublicCategoryReader } from './prisma-public-category.reader';
import {
  FOOD_VOCABULARY_READER,
  type FoodVocabularyReader,
} from '../application/ports/food-vocabulary.reader';
import { PrismaFoodVocabularyReader } from './prisma-food-vocabulary.reader';
import {
  PRODUCT_SELL_UNIT_FACTS_READER,
  type ProductSellUnitFactsReader,
} from '../application/ports/product-sell-unit-facts.reader';
import { PrismaProductSellUnitFactsReader } from './prisma-product-sell-unit-facts.reader';
import { PrismaSellUnitLabelsReader } from './prisma-sell-unit-labels.reader';
import { PrismaOfferNamesReader } from './prisma-offer-names.reader';
import {
  ON_SALE_SPANS_READER,
  type OnSaleSpansReader,
} from '../application/ports/on-sale-spans.reader';
import { PrismaOnSaleSpansReader } from './prisma-on-sale-spans.reader';
import { PrismaOfferSellUnitsReader } from './prisma-offer-sell-units.reader';
import { PrismaOfferSellUnitRepository } from './prisma-offer-sell-unit.repository';
import {
  OFFER_SELL_UNIT_REPOSITORY,
  type OfferSellUnitRepository,
  type OfferSkuReleaser,
} from '../application/ports/offer-sell-unit.repository';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { CertificationClaimTextMatcher } from './certification-claim-text-matcher';
import { CertificationClaimTermsCandidateMatcher } from './certification-claim-terms-candidate-matcher';
import { PrismaClaimTextImpactReader } from './prisma-claim-text-impact.reader';
import {
  CLAIM_TERMS_CANDIDATE_MATCHER,
  type ClaimTermsCandidateMatcher,
} from '../application/ports/claim-terms-candidate-matcher';
import {
  CLAIM_TEXT_IMPACT_READER,
  type ClaimTextImpactReader,
} from '../application/ports/claim-text-impact.reader';
import { CERTIFICATION_FACADE, type CertificationFacade } from '../../certification';
import { FIXED_TEXT_FLAGS, type FixedTextFlags } from '../../languages';
import { MARKET_LOCALES, type MarketLocales } from '../../../platform/languages/market-locales';
import { ConfigCatalogMarketPolicy } from './config-catalog-market-policy';
import { HmacRateCounterKeys, catalogStackSecret } from './hmac-rate-counter-keys';
import { PrismaRateCounterRepository } from './prisma-rate-counter.repository';
import { PrismaProductRevisionRepository } from './prisma-product-revision.repository';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import { PrismaWorkingCopyRepository } from './prisma-working-copy.repository';
import { PrismaAiListingSuggestionRepository } from './prisma-ai-listing-suggestion.repository';
import {
  AI_LISTING_SUGGESTION_REPOSITORY,
  type AiListingSuggestionRepository,
} from '../application/ports/ai-listing-suggestion.repository';
import { PrismaPlatformImportRepository } from './prisma-platform-import.repository';
import { PrismaSellerImportRepository } from './prisma-seller-import.repository';
import { PrismaSellerImportFactsReader } from './prisma-seller-import-facts.reader';
import {
  SELLER_IMPORT_REPOSITORY,
  type SellerImportRepository,
} from '../application/ports/seller-import.repository';
import {
  SELLER_IMPORT_FACTS_READER,
  type SellerImportFactsReader,
} from '../application/ports/seller-import-facts.reader';
import { ObjectImportFileStore } from './object-import-file-store';
import { ObjectImportPhotoStore } from './object-import-photo-store';
import { PrismaPlatformImportPhotoRepository } from './prisma-platform-import-photo.repository';
import {
  IMPORT_PHOTO_STORE,
  PLATFORM_IMPORT_PHOTO_REPOSITORY,
  type ImportPhotoStore,
  type PlatformImportPhotoRepository,
} from '../application/ports/platform-import-photo.repository';
import { IMPORT_FILE_STORE, type ImportFileStore } from '../application/ports/import-file-store';
import {
  PLATFORM_IMPORT_REPOSITORY,
  type PlatformImportRepository,
} from '../application/ports/platform-import.repository';
import {
  CATEGORY_PRODUCT_MOVE_STORE,
  type CategoryProductMoveStore,
} from '../application/ports/category-product-move.store';
import { PrismaCategoryProductMoveStore } from './prisma-category-product-move.store';
import { CheckedInAttributeSeed } from './seed/checked-in-attribute-seed';
import { PrismaAttributeRepository } from './prisma-attribute.repository';
import { CheckedInCategorySeed } from './seed/checked-in-category-seed';
import { CULTURE_SEED, type CultureSeed } from '../application/ports/culture-seed';
import { CheckedInCultureSeed } from './seed/checked-in-culture-seed';
import { PrismaPlatformCategoryRepository } from './prisma-platform-category.repository';
import { PrismaProductRepository } from './prisma-product.repository';
import {
  TAG_REEVALUATION_REQUESTS,
  type TagReevaluationRequestRepository,
} from '../application/ports/tag-reevaluation-requests';
import { PrismaTagReevaluationRequests } from './prisma-tag-reevaluation-requests';
import {
  OFFER_OWNER_NOTICES,
  type OfferOwnerNoticeRepository,
} from '../application/ports/offer-owner-notice.repository';
import { PrismaOfferOwnerNotices } from './prisma-offer-owner-notices';
import {
  MISSING_DETAILS_EMAIL_STORE,
  type MissingDetailsEmailStore,
} from '../application/ports/missing-details-email.store';
import { PrismaMissingDetailsEmailStore } from './prisma-missing-details-email.store';
import {
  TAG_SELECTION_READER,
  type TagSelectionReader,
} from '../application/ports/tag-selection.reader';
import { PrismaTagSelectionReader } from './prisma-tag-selection.reader';
import {
  OFFER_LISTINGS_READER,
  type OfferListingsReader,
} from '../application/ports/offer-listings.reader';
import { PrismaOfferListingsReader } from './prisma-offer-listings.reader';
import {
  PUBLISHED_PRODUCT_READER,
  type PublishedProductReader,
} from '../application/ports/published-product.reader';
import { PrismaPublishedProductReader } from './prisma-published-product.reader';
import {
  VARIANT_GTIN_REGISTRY,
  type VariantGtinRegistry,
} from '../application/ports/variant-gtin.registry';
import { PrismaVariantGtinRegistry } from './prisma-variant-gtin.registry';
import {
  PUBLISHED_IMAGES_READER,
  type PublishedImagesReader,
} from '../application/ports/published-images.reader';
import { PrismaPublishedImagesReader } from './prisma-published-images.reader';
import { BRAND_REPOSITORY, type BrandRepository } from '../application/ports/brand.repository';
import { BRAND_MERGE_STORE, type BrandMergeStore } from '../application/ports/brand-merge.store';
import { BRAND_READER, type BrandReader } from '../application/ports/brand.reader';
import {
  ATTRIBUTE_ADMIN_READER,
  type AttributeAdminReader,
} from '../application/ports/attribute-admin.reader';
import { PrismaAttributeAdminReader } from './prisma-attribute-admin.reader';
import {
  ATTRIBUTE_IMPACT_READER,
  type AttributeImpactReader,
} from '../application/ports/attribute-impact.reader';
import { PrismaAttributeImpactReader } from './prisma-attribute-impact.reader';
import {
  PRODUCT_DETAILS_GAP_READER,
  type ProductDetailsGapReader,
} from '../application/ports/product-details-gap.reader';
import { PrismaProductDetailsGapReader } from './prisma-product-details-gap.reader';
import { BRAND_ASSIGNER, type BrandAssigner } from '../application/ports/brand-assigner';
import {
  UNLINKED_BRAND_NAMES_STORE,
  type UnlinkedBrandNamesStore,
} from '../application/ports/unlinked-brand-names.store';
import {
  BUSINESS_ACTIVITY_REPOSITORY,
  type BusinessActivityRepository,
} from '../application/ports/business-activity.repository';
import {
  BUSINESS_ACTIVITY_READER,
  type BusinessActivityReader,
} from '../application/ports/business-activity.reader';
import {
  CULTURE_REPOSITORY,
  type CultureRepository,
} from '../application/ports/culture.repository';
import { CULTURE_READER, type CultureReader } from '../application/ports/culture.reader';
import { PrismaCultureRepository } from './prisma-culture.repository';
import { PrismaCultureReader } from './prisma-culture.reader';
import { PrismaBusinessActivityRepository } from './prisma-business-activity.repository';
import { PrismaBusinessActivityReader } from './prisma-business-activity.reader';
import { PrismaSellerCategoryExceptionRepository } from './prisma-seller-category-exception.repository';
import {
  SELLER_CATEGORY_EXCEPTION_REPOSITORY,
  type SellerCategoryExceptionRepository,
} from '../application/ports/seller-category-exception.repository';
import { TOPIC_REPOSITORY, type TopicRepository } from '../application/ports/topic.repository';
import { TOPIC_READER, type TopicReader } from '../application/ports/topic.reader';
import { PrismaTopicRepository } from './prisma-topic.repository';
import { PrismaTopicReader } from './prisma-topic.reader';
import { PrismaBrandRepository } from './prisma-brand.repository';
import { PrismaBrandMergeStore } from './prisma-brand-merge.store';
import { PrismaBrandReader } from './prisma-brand.reader';
import { PrismaAdminCategoryReader } from './prisma-admin-category.reader';
import { PrismaCategoryHistoryReader } from './prisma-category-history.reader';
import { PrismaProductRevisionHistoryReader } from './prisma-product-revision-history.reader';
import {
  CATEGORY_HISTORY_READER,
  type CategoryHistoryReader,
} from '../application/ports/category-history.reader';
import {
  PRODUCT_REVISION_HISTORY_READER,
  type ProductRevisionHistoryReader,
} from '../application/ports/product-revision-history.reader';
import { PrismaCategoryEditStore } from './prisma-category-edit.store';
import { PrismaBrandImageStore } from './prisma-brand-image.store';
import { PrismaCategoryImageStore } from './prisma-category-image.store';
import { SharpBrandImageProcessor } from './sharp-brand-image-processor';
import { PrismaCategoryAgeRuleStore } from './prisma-category-age-rule.store';
import { PrismaCategoryAllergenPresetStore } from './prisma-category-allergen-preset.store';
import { PrismaCategoryTaxRuleStore } from './prisma-category-tax-rule.store';
import {
  CATEGORY_TAX_RULE_STORE,
  type CategoryTaxRuleStore,
} from '../application/ports/category-tax-rule.store';
import { PrismaProductLinksStore } from './prisma-product-links.store';
import {
  PRODUCT_LINKS_STORE,
  type ProductLinksStore,
} from '../application/ports/product-links.store';
import {
  CATEGORY_ALLERGEN_PRESET_STORE,
  type CategoryAllergenPresetStore,
} from '../application/ports/category-allergen-preset.store';
import { ConfigAgeRuleRegions } from './config-age-rule-regions';
import {
  AGE_RULE_REGIONS,
  CATEGORY_AGE_RULE_STORE,
  type AgeRuleRegions,
  type CategoryAgeRuleStore,
} from '../application/ports/category-age-rule.store';
import {
  CATEGORY_IMAGE_STORE,
  type CategoryImageStore,
} from '../application/ports/category-image.store';
import {
  CATEGORY_EDIT_STORE,
  CATEGORY_RESTRUCTURE_STORE,
  type CategoryEditStore,
  type CategoryRestructureStore,
} from '../application/ports/category-edit.store';
import {
  ADMIN_CATEGORY_READER,
  type AdminCategoryReader,
} from '../application/ports/admin-category.reader';
import { PrismaBrandAssigner } from './prisma-brand.assigner';
import { PrismaUnlinkedBrandNamesStore } from './prisma-unlinked-brand-names.store';
import { PrismaBrandPicker } from './prisma-brand-picker';
import { BRAND_PICKER, type BrandPicker } from '../application/ports/brand-picker';

const CATALOG_SECRET = Symbol('CATALOG_SECRET');

/**
 * Binds the ports of slices 1 to 3. They live in `infrastructure/` because only this layer may reach
 * `PrismaService` (dependency-cruiser `persistence-internals-are-private`).
 */
import {
  VARIANT_ADMIN_READER,
  type VariantAdminReader,
} from '../application/ports/variant-admin.reader';
import {
  VARIANT_TYPE_SETTINGS_STORE,
  type VariantTypeSettingsStore,
} from '../application/ports/variant-type-settings.store';
import { PrismaVariantAdminReader } from './prisma-variant-admin.reader';
import { PrismaVariantTypeSettingsStore } from './prisma-variant-type-settings.store';

import { AiGateway } from '../../../platform/ai/ai-gateway';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { TAX_SECOND_ADMIN, type TaxSecondAdmin } from '../application/ports/tax-second-admin';
import {
  DESCRIPTION_WRITER_MODEL,
  DESCRIPTION_WRITER_SWITCHES,
  MARKET_DAY_CALENDAR,
  type DescriptionWriterModel,
  type DescriptionWriterSwitches,
  type MarketDayCalendar,
} from '../application/ports/description-writer';
import { FacadeDescriptionWriterSwitches } from './description-writer-switches';
import { GatewayDescriptionWriterModel } from './gateway-description-writer-model';
import {
  LABEL_PHOTO_PREPARER,
  LABEL_READ_MODEL,
  LABEL_READ_SWITCH,
  type LabelPhotoPreparer,
  type LabelReadModel,
  type LabelReadSwitch,
} from '../application/ports/label-read';
import {
  FOOD_BARCODE_SOURCE,
  FOOD_BARCODE_SWITCH,
  type FoodBarcodeSource,
  type FoodBarcodeSwitch,
} from '../application/ports/food-barcode';
import { OpenFoodFactsBarcodeSource } from './open-food-facts-barcode-source';
import { SettingsBarcodeSwitch } from './settings-barcode-switch';
import { GatewayLabelReadModel } from './gateway-label-read-model';
import { SettingsLabelReadSwitch } from './settings-label-read-switch';
import { SharpLabelPhotoPreparer } from './sharp-label-photo-preparer';
import { RegistryMarketDayCalendar } from './registry-market-day-calendar';
import {
  OFFER_REVIEW_INPUTS,
  OFFER_REVIEW_QUEUE_FACTS,
  type OfferReviewQueueFacts,
  OFFER_REVIEW_REFERRAL_STORE,
  type OfferReviewInputs,
  type OfferReviewReferralStore,
} from '../application/ports/offer-review';
import { FacadeOfferReviewInputs } from './facade-offer-review-inputs';
import {
  OFFER_POST_REVIEW_REPOSITORY,
  OFFER_POST_REVIEW_SAMPLER,
  type OfferPostReviewRepository,
  type OfferPostReviewSampler,
} from '../application/ports/offer-post-review';
import { PrismaOfferPostReviewRepository } from './prisma-offer-post-review.repository';
import { HmacOfferPostReviewSampler } from './hmac-offer-post-review-sampler';
import { HmacDietReviewSampler } from './hmac-diet-review-sampler';
import {
  PrismaDietReportRepository,
  PrismaDietReviewRepository,
  PrismaDietReviewSourceReader,
  PrismaFoodVerificationRepository,
} from './prisma-diet-review.repository';
import { PrismaDietFactsReader } from './prisma-diet-facts.reader';
import { SellersHandledAllergensReader } from './sellers-handled-allergens.reader';
import { SettingsFoodThresholdsReader } from './settings-food-thresholds.reader';
import { SettingsFoodBuyerDisplayReader } from './settings-food-buyer-display.reader';
import {
  DIET_FACTS_READER,
  FOOD_BUYER_DISPLAY_READER,
  FOOD_THRESHOLDS_READER,
  HANDLED_ALLERGENS_READER,
  type DietFactsReader,
  type FoodBuyerDisplayReader,
  type FoodThresholdsReader,
  type HandledAllergensReader,
} from '../application/ports/diet-facts';
import {
  DIET_REPORT_REPOSITORY,
  DIET_REVIEW_REPOSITORY,
  DIET_REVIEW_SAMPLER,
  DIET_REVIEW_SOURCE_READER,
  FOOD_VERIFICATION_REPOSITORY,
  type FoodVerificationRepository,
  type DietReportRepository,
  type DietReviewRepository,
  type DietReviewSampler,
  type DietReviewSourceReader,
} from '../application/ports/diet-review';
import {
  PrismaOfferReviewQueueFacts,
  PrismaOfferReviewReferralStore,
} from './prisma-offer-review-referral.store';
import {
  OFFER_REVIEW_STOPS_READER,
  type OfferReviewStopsReader,
} from '../application/ports/offer-review-stops.reader';
import { FacadeOfferReviewStopsReader } from './facade-offer-review-stops.reader';
import {
  OFFER_PENDING_CHANGE_REPOSITORY,
  type OfferPendingChangeRepository,
} from '../application/ports/offer-pending-change.repository';
import { PrismaOfferPendingChangeRepository } from './prisma-offer-pending-change.repository';
import { OfferEditReview } from '../application/offer-edit-review';
import { SellerReviewProbation } from '../application/seller-review-probation';
import {
  SELLER_REVIEW_STANDING_REPOSITORY,
  type SellerReviewStandingRepository,
} from '../application/ports/seller-review-standing.repository';
import { PrismaSellerReviewStandingRepository } from './prisma-seller-review-standing.repository';
import {
  CATEGORY_OFFER_REVIEW_FLAGS_STORE,
  type CategoryOfferReviewFlagsStore,
} from '../application/ports/category-offer-review-flags.store';
import { PrismaCategoryOfferReviewFlagsStore } from './prisma-category-offer-review-flags.store';
import {
  SELLER_OFFER_REVIEW_FLAGS_READER,
  type SellerOfferReviewFlagsReader,
} from '../application/ports/seller-offer-review-flags.reader';
import { SellersOfferReviewFlagsReader } from './sellers-offer-review-flags.reader';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';

export const catalogProviders: readonly Provider[] = [
  {
    // Counts for the languages publish gate (language module build phase 10).
    provide: CATALOG_FIXED_LISTS,
    inject: [PrismaService, UNIT_OF_WORK],
    useFactory: (prisma: PrismaService, unitOfWork: UnitOfWork): FixedListCoverageSource =>
      new PrismaCatalogFixedLists(prisma, unitOfWork),
  },
  {
    provide: CATALOG_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CatalogWorkQueueCountReader =>
      new PrismaCatalogWorkQueueCountReader(prisma),
  },
  {
    provide: DESCRIPTION_WRITER_MODEL,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): DescriptionWriterModel =>
      new GatewayDescriptionWriterModel(gateway),
  },
  {
    provide: LABEL_READ_MODEL,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): LabelReadModel => new GatewayLabelReadModel(gateway),
  },
  {
    provide: LABEL_READ_SWITCH,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): LabelReadSwitch =>
      new SettingsLabelReadSwitch(settings),
  },
  {
    provide: FOOD_BARCODE_SOURCE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): FoodBarcodeSource =>
      new OpenFoodFactsBarcodeSource(config.foodBarcodeUserAgent),
  },
  {
    provide: FOOD_BARCODE_SWITCH,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): FoodBarcodeSwitch =>
      new SettingsBarcodeSwitch(settings),
  },
  {
    provide: LABEL_PHOTO_PREPARER,
    useFactory: (): LabelPhotoPreparer => new SharpLabelPhotoPreparer(),
  },
  {
    provide: TAX_SECOND_ADMIN,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): TaxSecondAdmin => ({
      rule: (context) => settings.taxSecondAdmin(context),
    }),
  },
  {
    provide: DESCRIPTION_WRITER_SWITCHES,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): DescriptionWriterSwitches =>
      new FacadeDescriptionWriterSwitches(settings),
  },
  {
    provide: SELLER_REVIEW_STANDING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerReviewStandingRepository =>
      new PrismaSellerReviewStandingRepository(prisma),
  },
  {
    provide: CATEGORY_OFFER_REVIEW_FLAGS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryOfferReviewFlagsStore =>
      new PrismaCategoryOfferReviewFlagsStore(prisma),
  },
  {
    provide: SELLER_OFFER_REVIEW_FLAGS_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerOfferReviewFlagsReader =>
      new SellersOfferReviewFlagsReader(sellers),
  },
  {
    provide: OFFER_REVIEW_INPUTS,
    inject: [
      SETTINGS_FACADE,
      SELLER_OFFER_REVIEW_FLAGS_READER,
      UNIT_OF_WORK,
      SELLER_REVIEW_STANDING_REPOSITORY,
      CATEGORY_OFFER_REVIEW_FLAGS_STORE,
      CATEGORY_PATHS_READER,
      OFFER_POST_REVIEW_REPOSITORY,
    ],
    useFactory: (
      settings: SettingsFacade,
      sellerFlags: SellerOfferReviewFlagsReader,
      unitOfWork: UnitOfWork,
      standings: SellerReviewStandingRepository,
      categoryFlags: CategoryOfferReviewFlagsStore,
      categoryPaths: CategoryPathsReader,
      postReviews: OfferPostReviewRepository,
    ): OfferReviewInputs =>
      new FacadeOfferReviewInputs({
        settings,
        sellerFlags,
        unitOfWork,
        standings,
        categoryFlags,
        categoryPaths,
        postReviews,
      }),
  },
  {
    provide: OFFER_POST_REVIEW_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferPostReviewRepository =>
      new PrismaOfferPostReviewRepository(prisma),
  },
  {
    // Its own HKDF label from the catalog stack secret (slice 6); the key is never logged.
    provide: OFFER_POST_REVIEW_SAMPLER,
    inject: [CATALOG_SECRET],
    useFactory: (secret: Uint8Array): OfferPostReviewSampler =>
      new HmacOfferPostReviewSampler(secret),
  },
  // Diet and allergen DA2: the Diet review queue, its product reads and its keyed sample (its own
  // HKDF label from the catalog stack secret; the key is never logged).
  {
    provide: DIET_REVIEW_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DietReviewRepository =>
      new PrismaDietReviewRepository(prisma),
  },
  // DA2 part 4: the "last verified" date of food facts.
  {
    provide: FOOD_VERIFICATION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FoodVerificationRepository =>
      new PrismaFoodVerificationRepository(prisma),
  },
  // DA2 part 4: buyer reports of a mistake in food facts.
  {
    provide: DIET_REPORT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DietReportRepository =>
      new PrismaDietReportRepository(prisma),
  },
  {
    provide: DIET_REVIEW_SOURCE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DietReviewSourceReader =>
      new PrismaDietReviewSourceReader(prisma),
  },
  {
    provide: DIET_REVIEW_SAMPLER,
    inject: [CATALOG_SECRET],
    useFactory: (secret: Uint8Array): DietReviewSampler => new HmacDietReviewSampler(secret),
  },
  // Diet and allergen DA2: the reads of `dietFacts`, the sellers' shop level (fail closed) and the
  // computed-label thresholds (safe values on any failure).
  {
    provide: DIET_FACTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DietFactsReader => new PrismaDietFactsReader(prisma),
  },
  {
    provide: HANDLED_ALLERGENS_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): HandledAllergensReader =>
      new SellersHandledAllergensReader(sellers),
  },
  {
    provide: FOOD_THRESHOLDS_READER,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): FoodThresholdsReader =>
      new SettingsFoodThresholdsReader(settings),
  },
  {
    provide: FOOD_BUYER_DISPLAY_READER,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): FoodBuyerDisplayReader =>
      new SettingsFoodBuyerDisplayReader(settings),
  },
  {
    provide: SellerReviewProbation,
    inject: [
      SELLER_REVIEW_STANDING_REPOSITORY,
      SELLER_OFFER_REVIEW_FLAGS_READER,
      OFFER_REVIEW_INPUTS,
      AUDIT_WRITER,
    ],
    useFactory: (
      standings: SellerReviewStandingRepository,
      sellerFlags: SellerOfferReviewFlagsReader,
      inputs: OfferReviewInputs,
      audit: AuditWriter,
    ): SellerReviewProbation =>
      new SellerReviewProbation({ standings, sellerFlags, inputs, audit }),
  },
  {
    provide: OFFER_REVIEW_QUEUE_FACTS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferReviewQueueFacts =>
      new PrismaOfferReviewQueueFacts(prisma),
  },
  {
    provide: OFFER_REVIEW_STOPS_READER,
    inject: [SETTINGS_FACADE, SELLERS_FACADE],
    useFactory: (settings: SettingsFacade, sellers: SellersFacade): OfferReviewStopsReader =>
      new FacadeOfferReviewStopsReader(settings, sellers),
  },
  {
    provide: OFFER_REVIEW_REFERRAL_STORE,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): OfferReviewReferralStore =>
      new PrismaOfferReviewReferralStore(prisma, ids),
  },
  {
    provide: OFFER_PENDING_CHANGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferPendingChangeRepository =>
      new PrismaOfferPendingChangeRepository(prisma),
  },
  {
    provide: OfferEditReview,
    inject: [
      OFFER_REVIEW_INPUTS,
      OFFER_REVIEW_REFERRAL_STORE,
      OFFER_PENDING_CHANGE_REPOSITORY,
      AUDIT_WRITER,
      ID_GENERATOR,
    ],
    useFactory: (
      inputs: OfferReviewInputs,
      referrals: OfferReviewReferralStore,
      pendingChanges: OfferPendingChangeRepository,
      audit: AuditWriter,
      ids: IdGenerator,
    ): OfferEditReview => new OfferEditReview({ inputs, referrals, pendingChanges, audit, ids }),
  },
  {
    provide: MARKET_DAY_CALENDAR,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketDayCalendar =>
      new RegistryMarketDayCalendar(markets),
  },
  // ADR-0031 decision 3: the binding of `certification.matchClaimTerms` (the placeholder is gone).
  {
    provide: CLAIM_TEXT_MATCHER,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): ClaimTextMatcher =>
      new CertificationClaimTextMatcher(certification),
  },
  // Request X-1: the candidate-terms match behind `claim-terms.impact-count` (design 6.5).
  {
    provide: CLAIM_TERMS_CANDIDATE_MATCHER,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): ClaimTermsCandidateMatcher =>
      new CertificationClaimTermsCandidateMatcher(certification),
  },
  {
    provide: CLAIM_TEXT_IMPACT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ClaimTextImpactReader =>
      new PrismaClaimTextImpactReader(prisma),
  },
  {
    provide: CATEGORY_RETIREMENT_CHECK,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): CategoryRetirementCheck =>
      new CertificationCategoryRetirement(certification),
  },
  {
    provide: CLAIM_TERM_LOCALES,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): ClaimTermLocales =>
      new CertificationClaimTermLocales(certification),
  },
  {
    provide: CERTIFICATE_WORDS,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): CertificateWords =>
      new CertificationCertificateWords(certification),
  },
  {
    provide: STARTING_NAME_FLAGS,
    inject: [FIXED_TEXT_FLAGS],
    useFactory: (flags: FixedTextFlags): StartingNameFlags => new LanguagesStartingNameFlags(flags),
  },
  {
    provide: ATTRIBUTE_DEFINITION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeDefinitionStore =>
      new PrismaAttributeDefinitionStore(prisma),
  },
  {
    provide: FEATURE_SET_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FeatureSetStore => new PrismaFeatureSetStore(prisma),
  },
  {
    provide: CATEGORY_ATTRIBUTE_LINK_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryAttributeLinkStore =>
      new PrismaCategoryAttributeLinkStore(prisma),
  },
  {
    provide: ATTRIBUTE_RELAXATION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeRelaxationStore =>
      new PrismaAttributeRelaxationStore(prisma),
  },
  {
    provide: ATTRIBUTE_VALUE_SUGGESTION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeValueSuggestionStore =>
      new PrismaAttributeValueSuggestionStore(prisma),
  },
  {
    provide: VARIANT_REQUEST_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): VariantRequestStore =>
      new PrismaVariantRequestStore(prisma),
  },
  {
    provide: TOPIC_SUGGESTION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TopicSuggestionStore =>
      new PrismaTopicSuggestionStore(prisma),
  },
  {
    provide: CATALOG_MARKET_POLICY,
    inject: [MarketRegistry, MARKET_LOCALES],
    useFactory: (markets: MarketRegistry, locales: MarketLocales): CatalogMarketPolicy =>
      new ConfigCatalogMarketPolicy(markets, locales),
  },
  {
    provide: PRODUCT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductRepository => new PrismaProductRepository(prisma),
  },
  {
    provide: BRAND_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): BrandRepository =>
      new PrismaBrandRepository(prisma, ids),
  },
  {
    provide: BRAND_MERGE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandMergeStore => new PrismaBrandMergeStore(prisma),
  },
  {
    provide: ADMIN_CATEGORY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminCategoryReader =>
      new PrismaAdminCategoryReader(prisma),
  },
  {
    provide: PRODUCT_REVISION_HISTORY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductRevisionHistoryReader =>
      new PrismaProductRevisionHistoryReader(prisma),
  },
  {
    provide: CATEGORY_HISTORY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryHistoryReader =>
      new PrismaCategoryHistoryReader(prisma),
  },
  {
    provide: CATEGORY_EDIT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryEditStore => new PrismaCategoryEditStore(prisma),
  },
  {
    provide: CATEGORY_IMAGE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryImageStore => new PrismaCategoryImageStore(prisma),
  },
  {
    provide: BRAND_IMAGE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandImageStore => new PrismaBrandImageStore(prisma),
  },
  {
    provide: BRAND_IMAGE_PROCESSOR,
    useFactory: (): BrandImageProcessor => new SharpBrandImageProcessor(),
  },
  {
    provide: PRODUCT_LINKS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductLinksStore => new PrismaProductLinksStore(prisma),
  },
  {
    provide: CATEGORY_ALLERGEN_PRESET_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryAllergenPresetStore =>
      new PrismaCategoryAllergenPresetStore(prisma),
  },
  {
    provide: CATEGORY_TAX_RULE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryTaxRuleStore =>
      new PrismaCategoryTaxRuleStore(prisma),
  },
  {
    provide: PRODUCT_TAX_CORRECTION_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductTaxCorrectionStore =>
      new PrismaProductTaxCorrectionStore(prisma),
  },
  {
    provide: PRODUCT_TAX_ACCEPTANCE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductTaxAcceptanceStore =>
      new PrismaProductTaxAcceptanceStore(prisma),
  },
  {
    provide: CATEGORY_AGE_RULE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryAgeRuleStore =>
      new PrismaCategoryAgeRuleStore(prisma),
  },
  {
    provide: AGE_RULE_REGIONS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): AgeRuleRegions => new ConfigAgeRuleRegions(markets),
  },
  {
    // The same store class: the restructure facts read the same tables in the same unit.
    provide: CATEGORY_RESTRUCTURE_STORE,
    inject: [CATEGORY_EDIT_STORE],
    useFactory: (store: PrismaCategoryEditStore): CategoryRestructureStore => store,
  },
  {
    provide: BRAND_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandReader => new PrismaBrandReader(prisma),
  },
  {
    provide: ATTRIBUTE_ADMIN_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeAdminReader =>
      new PrismaAttributeAdminReader(prisma),
  },
  {
    provide: ATTRIBUTE_IMPACT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeImpactReader =>
      new PrismaAttributeImpactReader(prisma),
  },
  {
    provide: PRODUCT_DETAILS_GAP_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductDetailsGapReader =>
      new PrismaProductDetailsGapReader(prisma),
  },
  {
    provide: BUSINESS_ACTIVITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BusinessActivityRepository =>
      new PrismaBusinessActivityRepository(prisma),
  },
  {
    provide: SELLER_CATEGORY_EXCEPTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerCategoryExceptionRepository =>
      new PrismaSellerCategoryExceptionRepository(prisma),
  },
  {
    provide: BUSINESS_ACTIVITY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BusinessActivityReader =>
      new PrismaBusinessActivityReader(prisma),
  },
  {
    provide: TOPIC_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TopicRepository => new PrismaTopicRepository(prisma),
  },
  {
    provide: TOPIC_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TopicReader => new PrismaTopicReader(prisma),
  },
  {
    provide: CULTURE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CultureRepository => new PrismaCultureRepository(prisma),
  },
  {
    provide: CULTURE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CultureReader => new PrismaCultureReader(prisma),
  },
  {
    provide: BRAND_ASSIGNER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandAssigner => new PrismaBrandAssigner(prisma),
  },
  {
    provide: BRAND_PICKER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandPicker => new PrismaBrandPicker(prisma),
  },
  {
    provide: UNLINKED_BRAND_NAMES_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): UnlinkedBrandNamesStore =>
      new PrismaUnlinkedBrandNamesStore(prisma),
  },
  {
    provide: OFFER_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): OfferRepository =>
      new PrismaOfferRepository(prisma, ids),
  },
  {
    provide: OFFER_SELL_UNIT_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (
      prisma: PrismaService,
      ids: IdGenerator,
    ): OfferSellUnitRepository & OfferSkuReleaser => new PrismaOfferSellUnitRepository(prisma, ids),
  },
  {
    provide: OFFER_LISTINGS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferListingsReader =>
      new PrismaOfferListingsReader(prisma),
  },
  {
    provide: PUBLISHED_PRODUCT_READER,
    inject: [PrismaService, CATALOG_MARKET_POLICY],
    useFactory: (prisma: PrismaService, policy: CatalogMarketPolicy): PublishedProductReader =>
      new PrismaPublishedProductReader(prisma, (market) => policy.units(market)),
  },
  {
    provide: VARIANT_GTIN_REGISTRY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): VariantGtinRegistry =>
      new PrismaVariantGtinRegistry(prisma),
  },
  {
    provide: PUBLISHED_IMAGES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PublishedImagesReader =>
      new PrismaPublishedImagesReader(prisma),
  },
  // The fan-out work queue (design 5.4; data design 3.18).
  {
    provide: TAG_REEVALUATION_REQUESTS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TagReevaluationRequestRepository =>
      new PrismaTagReevaluationRequests(prisma),
  },
  // The pending warnings to Offer owners (certification request C-6; data design 3.27).
  {
    provide: OFFER_OWNER_NOTICES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferOwnerNoticeRepository =>
      new PrismaOfferOwnerNotices(prisma),
  },
  // The "Email sellers" requests of the Missing details report (attributes package A4-4).
  {
    provide: MISSING_DETAILS_EMAIL_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MissingDetailsEmailStore =>
      new PrismaMissingDetailsEmailStore(prisma),
  },
  // The tag selections of the certification-event re-ask and the reconciliation (design 5.5, 5.6).
  {
    provide: TAG_SELECTION_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TagSelectionReader => new PrismaTagSelectionReader(prisma),
  },
  // The same store answers the seller's Offer on a product (design 5.1a).
  { provide: OWN_OFFER_FINDER, useExisting: OFFER_REPOSITORY },
  // catalog design 5; ADR-0028: `certification.evaluateClaims` and the active type codes.
  {
    provide: CLAIM_EVALUATOR,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): ClaimEvaluator =>
      new CertificationClaimEvaluator(certification),
  },
  {
    provide: CATEGORY_PATHS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryPathsReader =>
      new PrismaCategoryPathsReader(prisma),
  },
  {
    provide: OWN_CATALOG_READER,
    inject: [PrismaService, CATALOG_MARKET_POLICY],
    useFactory: (prisma: PrismaService, policy: CatalogMarketPolicy): OwnCatalogReader =>
      new PrismaOwnCatalogReader(prisma, policy),
  },
  {
    provide: ADMIN_PRODUCTS_READER,
    inject: [PrismaService, CATALOG_MARKET_POLICY],
    useFactory: (prisma: PrismaService, policy: CatalogMarketPolicy): AdminProductsReader =>
      new PrismaAdminProductsReader(prisma, policy),
  },
  {
    provide: ADMIN_VARIANTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminVariantsReader =>
      new PrismaAdminVariantsReader(prisma),
  },
  {
    provide: CUSTOM_VARIANT_LABELS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CustomVariantLabelsReader =>
      new PrismaCustomVariantLabelsReader(prisma),
  },
  {
    provide: SAVED_FILTER_REPOSITORY,
    inject: [SAVED_FILTER_STORE],
    useFactory: (store: SavedFilterStore): SavedFilterRepository =>
      new PrismaSavedFilterRepository(store),
  },
  {
    provide: SELLER_SAVED_FILTER_REPOSITORY,
    inject: [SAVED_FILTER_STORE],
    useFactory: (store: SavedFilterStore): SellerSavedFilterRepository =>
      new PrismaSellerSavedFilterRepository(store),
  },
  cultureMembersProvider,
  // The sources of the culture visibility rule (multi-culture package 3a).
  {
    provide: SELLER_MEMBER_CULTURES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerMemberCultures =>
      new SellersMemberCultures(sellers),
  },
  {
    provide: SELLER_CERTIFICATE_TYPES,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): SellerCertificateTypes =>
      new CertificationSellerCertificateTypes(certification),
  },
  {
    provide: SELLER_ELIGIBILITY_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerEligibilityReader =>
      new SellersSellerEligibilityReader(sellers),
  },
  {
    provide: SELLER_DRAFTING_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDraftingReader =>
      new SellersSellerDraftingReader(sellers),
  },
  {
    provide: SELLER_ELIGIBILITY_STATUS_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerEligibilityStatusReader =>
      new SellersSellerEligibilityReader(sellers),
  },
  {
    provide: SELLER_ACTIVITY_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerActivityReader =>
      new SellersSellerActivityReader(sellers),
  },
  {
    provide: SELLER_REVIEW_ACTIVITIES_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerReviewActivitiesReader =>
      new SellersSellerActivityReader(sellers),
  },
  {
    provide: OFFER_REVIEW_CHECKLIST_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferReviewChecklistStore =>
      new PrismaOfferReviewChecklistStore(prisma),
  },
  {
    provide: SELLER_NAMES_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerNamesReader =>
      new SellersSellerNamesReader(sellers),
  },
  {
    provide: STORE_NAME_SEARCH,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreNameSearch => new SellersStoreNameSearch(sellers),
  },
  {
    provide: ALLOWED_PRODUCT_TYPES_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): AllowedProductTypesReader =>
      new SellersAllowedProductTypesReader(sellers),
  },
  {
    provide: OFFER_NAMES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferNamesReader => new PrismaOfferNamesReader(prisma),
  },
  {
    provide: ACTIVE_OFFER_COUNTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ActiveOfferCountsReader =>
      new PrismaActiveOfferCountsReader(prisma),
  },
  {
    provide: OFFER_TAX_CATEGORIES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferTaxCategoriesReader =>
      new PrismaOfferTaxCategoriesReader(prisma),
  },
  {
    provide: OFFER_SHIPPING_SAFETY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferShippingSafetyReader =>
      new PrismaOfferShippingSafetyReader(prisma),
  },
  {
    provide: PLATFORM_PRODUCT_SEARCH_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PlatformProductSearchReader =>
      new PrismaPlatformProductSearchReader(prisma),
  },
  {
    provide: COMMISSION_OFFERS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionOffersReader =>
      new PrismaCommissionOffersReader(prisma),
  },
  {
    provide: OFFER_PRIMARY_CATEGORIES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferPrimaryCategoriesReader =>
      new PrismaOfferPrimaryCategoriesReader(prisma),
  },
  {
    provide: PENDING_PRODUCT_REVISIONS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PendingProductRevisionsReader =>
      new PrismaPendingProductRevisionsReader(prisma),
  },
  {
    provide: SELLER_PRODUCT_OWNERS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerProductOwnersReader =>
      new PrismaSellerProductOwnersReader(prisma),
  },
  {
    provide: SELLER_DRAFTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerDraftsReader => new PrismaSellerDraftsReader(prisma),
  },
  {
    provide: SELLER_OFFER_TEXTS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerOfferTexts => new PrismaSellerOfferTexts(prisma),
  },
  {
    provide: SELLERS_WITH_PRODUCTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellersWithProductsReader =>
      new PrismaSellersWithProductsReader(prisma),
  },
  {
    provide: PRODUCT_GROUPS_READER,
    inject: [PrismaService, CATEGORY_PATHS_READER],
    useFactory: (prisma: PrismaService, paths: CategoryPathsReader): ProductGroupsReader =>
      new PrismaProductGroupsReader(prisma, paths),
  },
  {
    provide: PRODUCT_LINKING_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductLinkingReader =>
      new PrismaProductLinkingReader(prisma),
  },
  {
    provide: PUBLISHED_PRODUCT_CARDS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PublishedProductCardsReader =>
      new PrismaPublishedProductCardsReader(prisma),
  },
  {
    provide: CATEGORY_TREE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryTreeReader => new PrismaCategoryTreeReader(prisma),
  },
  {
    provide: FOOD_VOCABULARY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FoodVocabularyReader =>
      new PrismaFoodVocabularyReader(prisma),
  },
  {
    provide: PUBLIC_CATEGORY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PublicCategoryReader =>
      new PrismaPublicCategoryReader(prisma),
  },
  {
    provide: PRODUCT_SELL_UNIT_FACTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductSellUnitFactsReader =>
      new PrismaProductSellUnitFactsReader(prisma),
  },
  {
    provide: SELL_UNIT_LABELS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellUnitLabelsReader =>
      new PrismaSellUnitLabelsReader(prisma),
  },
  {
    provide: ON_SALE_SPANS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OnSaleSpansReader => new PrismaOnSaleSpansReader(prisma),
  },
  {
    provide: OFFER_SELL_UNITS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferSellUnitsReader =>
      new PrismaOfferSellUnitsReader(prisma),
  },
  {
    provide: OFFER_SEARCH_FACTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferSearchFactsReader =>
      new PrismaOfferSearchFactsReader(prisma),
  },
  {
    provide: SEARCH_FILTER_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SearchFilterReader => new PrismaSearchFilterReader(prisma),
  },
  {
    provide: PLATFORM_CATEGORY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PlatformCategoryRepository =>
      new PrismaPlatformCategoryRepository(prisma),
  },
  {
    provide: CATEGORY_SEED,
    useFactory: (): CategorySeed => new CheckedInCategorySeed(),
  },
  {
    provide: CULTURE_SEED,
    useFactory: (): CultureSeed => new CheckedInCultureSeed(),
  },
  {
    provide: ATTRIBUTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AttributeRepository =>
      new PrismaAttributeRepository(prisma),
  },
  {
    provide: ATTRIBUTE_SEED,
    useFactory: (): AttributeSeed => new CheckedInAttributeSeed(),
  },
  {
    provide: STARTING_NAMES_SOURCE,
    useFactory: (): StartingNamesSource => new FileStartingNamesSource(),
  },
  {
    provide: NAMES_ONCE_GIVEN,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): NamesOnceGiven => new PrismaNamesOnceGiven(prisma),
  },
  {
    provide: CATEGORY_PRODUCT_MOVE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryProductMoveStore =>
      new PrismaCategoryProductMoveStore(prisma),
  },
  {
    provide: PLATFORM_IMPORT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PlatformImportRepository =>
      new PrismaPlatformImportRepository(prisma),
  },
  {
    provide: PLATFORM_IMPORT_PHOTO_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PlatformImportPhotoRepository =>
      new PrismaPlatformImportPhotoRepository(prisma),
  },
  {
    provide: IMPORT_PHOTO_STORE,
    inject: [OBJECT_STORE],
    useFactory: (store: ObjectStore): ImportPhotoStore => new ObjectImportPhotoStore(store),
  },
  {
    provide: SELLER_IMPORT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerImportRepository =>
      new PrismaSellerImportRepository(prisma),
  },
  {
    provide: SELLER_IMPORT_FACTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerImportFactsReader =>
      new PrismaSellerImportFactsReader(prisma),
  },
  {
    provide: IMPORT_FILE_STORE,
    inject: [OBJECT_STORE],
    useFactory: (store: ObjectStore): ImportFileStore => new ObjectImportFileStore(store),
  },
  {
    provide: AI_LISTING_SUGGESTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AiListingSuggestionRepository =>
      new PrismaAiListingSuggestionRepository(prisma),
  },
  {
    provide: WORKING_COPY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WorkingCopyRepository & WorkingCopyRemover =>
      new PrismaWorkingCopyRepository(prisma),
  },
  {
    provide: PRODUCT_REVISION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductRevisionRepository =>
      new PrismaProductRevisionRepository(prisma),
  },
  {
    provide: PRODUCT_IMAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductImageRepository =>
      new PrismaProductImageRepository(prisma),
  },
  {
    provide: PHOTO_STUDIO_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PhotoStudioRepository & UncheckedPhotoQueue =>
      new PrismaPhotoStudioRepository(prisma),
  },
  {
    provide: PHOTO_MARK_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PhotoMarkReader => new PrismaPhotoMarkReader(prisma),
  },
  {
    provide: SELLER_PHOTO_STUDIO_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerPhotoStudioReader =>
      new PrismaSellerPhotoStudioReader(prisma),
  },
  { provide: STUDIO_PRIORITY, useValue: 0 },
  {
    provide: PHOTO_STUDIO_JOB_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PhotoStudioJobStore =>
      new PrismaPhotoStudioJobStore(prisma),
  },
  {
    // No engine yet: the photo keeps its own background (phase 2b adds the local-cpu adapter).
    provide: CUTOUT_ENGINE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): CutoutEngine | null => {
      // Building the engine starts nothing: a child process exists only while a photo is cut out,
      // and only the photo worker runs studio jobs.
      const { photoCutout } = config;
      if (
        photoCutout.engine !== 'local-cpu' ||
        photoCutout.modelPath === null ||
        photoCutout.modelSha256 === null
      ) {
        return null;
      }
      return new LocalCpuCutoutEngine({
        modelPath: photoCutout.modelPath,
        modelSha256: photoCutout.modelSha256,
        memoryNeedBytes: photoCutout.memoryNeedBytes,
        timeoutMs: photoCutout.timeoutMs,
        child: { command: process.execPath, args: [defaultChildScript()] },
      });
    },
  },
  {
    // A seller's background removal and its monthly quota (phase 2d), from memberships.
    provide: PHOTO_STUDIO_ENTITLEMENTS,
    inject: [MEMBERSHIPS_FACADE],
    useFactory: (memberships: MembershipsFacade): PhotoStudioEntitlements =>
      new MembershipsPhotoStudioEntitlements(memberships),
  },
  {
    provide: PHOTO_STUDIO_RUN_LIMITS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): PhotoStudioRunLimits => ({
      jobTimeoutMs: config.photoWorker.jobTimeoutMs,
      cutoutMaxQueue: config.photoCutout.maxQueue,
      cutoutMaxLoadPerCpu: config.photoCutout.maxLoadPerCpu,
    }),
  },
  {
    // CSV is read by the domain; XLSX by exceljs, behind the container checks (catalog 14a).
    provide: IMPORT_FILE_PARSERS,
    useFactory: (): ImportFileParsers => [csvParser, xlsxParser],
  },
  {
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: IMAGE_PROCESSOR,
    useFactory: (): ImageProcessor => new SharpImageProcessor(),
  },
  {
    provide: RATE_COUNTER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RateCounterRepository =>
      new PrismaRateCounterRepository(prisma),
  },
  // The same store, read only (the preview's contact-text mark, slice 7b).
  { provide: RATE_COUNTER_WINDOWS, useExisting: RATE_COUNTER_REPOSITORY },
  {
    // The local stand-in of the catalog stack secret refuses production (K1).
    provide: CATALOG_SECRET,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): Uint8Array => catalogStackSecret(config),
  },
  {
    provide: RATE_COUNTER_KEYS,
    inject: [CATALOG_SECRET],
    useFactory: (secret: Uint8Array): RateCounterKeys => new HmacRateCounterKeys(secret),
  },
  {
    provide: VARIANT_ADMIN_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): VariantAdminReader => new PrismaVariantAdminReader(prisma),
  },
  {
    provide: VARIANT_TYPE_SETTINGS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): VariantTypeSettingsStore =>
      new PrismaVariantTypeSettingsStore(prisma),
  },
  {
    provide: SELLER_CATEGORY_STORE,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): SellerCategoryStore =>
      new PrismaSellerCategoryStore(prisma, ids),
  },
  {
    provide: CATEGORY_PROPOSAL_CAPABILITY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): CategoryProposalCapability =>
      new SellersCategoryProposalCapability(sellers),
  },
  {
    provide: CATEGORY_PROPOSAL_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): CategoryProposalPolicy => {
      const policy = new ConfigCatalogMarketPolicy(markets);
      return { maxPending: (market) => policy.maxPendingCategoryProposals(market) };
    },
  },
  // "Scan existing content" (blocked words phase 6): this module's source.
  prismaOfferDescriptionScanSourceProvider,
];
