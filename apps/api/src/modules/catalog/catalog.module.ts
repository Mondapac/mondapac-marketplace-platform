import { CertificationModule } from '../certification';
import { registerCapabilities } from '../../platform/ai/capability-registry';
import { CATALOG_AI_CAPABILITIES } from './contracts/ai-capabilities';
import { registerEvaluationSuites } from '../../platform/ai/evaluations/evaluation-suite';
import { CATALOG_AI_EVALUATION_SUITES } from './contracts/ai-evaluation-suites';
import { CountClaimsWithoutCertificate } from './application/use-cases/count-claims-without-certificate.use-case';
import { CountPendingOffers } from './application/use-cases/count-pending-offers.use-case';
import { CountPendingRevisions } from './application/use-cases/count-pending-revisions.use-case';
import { CountBrandMerges } from './application/use-cases/count-brand-merges.use-case';
import { CountCategoryProposals } from './application/use-cases/count-category-proposals.use-case';
import { CountOfferChanges } from './application/use-cases/count-offer-changes.use-case';
import { CountOfferPostReviews } from './application/use-cases/count-offer-post-reviews.use-case';
import { CountDietReviews } from './application/use-cases/count-diet-reviews.use-case';
import { CountPhotosNeedAttention } from './application/use-cases/count-photos-need-attention.use-case';
import {
  CATALOG_WORK_QUEUE_COUNT_READER,
  type CatalogWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { CatalogWorkQueueFacadeImplementation } from './presentation/catalog-work-queue.facade';
import { CATALOG_WORK_QUEUE_FACADE } from './contracts/catalog-work-queue.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  createSystemChangeRegistrar,
  OPEN_CHANGE_REVIEWS,
  SYSTEM_ACTION_PROPOSER,
  SYSTEM_REQUEST_RECORDER,
} from '../system-requests';
import {
  AttributeActionApplier,
  CategoryActionApplier,
  FeatureSetCreateApplier,
  ProductsMoveApplier,
  type CatalogueStructureDependencies,
} from './application/catalogue-appliers';
import {
  AttributeCreateReverter,
  CategoryCreateReverter,
  CategoryMoveReverter,
  CategoryReorderReverter,
} from './application/catalogue-structure-reverters';
import {
  AttributeDefinitionReverter,
  CategoryDetailsReverter,
  CategoryLinksReverter,
  type CatalogueRevertDependencies,
} from './application/catalogue-reverters';
import {
  ATTRIBUTE_DEFINITION_SUBJECT_KIND,
  CATALOGUE_REVIEW_AREA,
  CATEGORY_DETAILS_SUBJECT_KIND,
  CATEGORY_LINKS_SUBJECT_KIND,
  NO_REVIEW,
  ATTRIBUTE_CREATE_SUBJECT_KIND,
  ATTRIBUTE_DISCARD_SUBJECT_KIND,
  ATTRIBUTE_RESTRUCTURE_SUBJECT_KIND,
  CATEGORY_CREATE_SUBJECT_KIND,
  CATEGORY_DISCARD_SUBJECT_KIND,
  CATEGORY_MOVE_SUBJECT_KIND,
  CATEGORY_PRODUCTS_MOVE_SUBJECT_KIND,
  CATEGORY_REORDER_SUBJECT_KIND,
  CATEGORY_RESTRUCTURE_SUBJECT_KIND,
  FEATURE_SET_CREATE_SUBJECT_KIND,
} from './application/catalogue-review';
import { CatalogReferencesModule } from './infrastructure/catalog-references.module';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import {
  AUTHORISATION_CHECK,
  JOB_CALL_CONTEXTS,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../platform/authz';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_TRAIL_READER } from '../../platform/audit/audit-trail-reader';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  OFFER_REVIEW_INPUTS,
  OFFER_REVIEW_QUEUE_FACTS,
  OFFER_REVIEW_REFERRAL_STORE,
} from './application/ports/offer-review';
import { OFFER_REVIEW_STOPS_READER } from './application/ports/offer-review-stops.reader';
import { OFFER_PENDING_CHANGE_REPOSITORY } from './application/ports/offer-pending-change.repository';
import { OfferEditReview } from './application/offer-edit-review';
import { SellerReviewProbation } from './application/seller-review-probation';
import { SELLER_REVIEW_STANDING_REPOSITORY } from './application/ports/seller-review-standing.repository';
import { CATEGORY_OFFER_REVIEW_FLAGS_STORE } from './application/ports/category-offer-review-flags.store';
import { SELLER_OFFER_REVIEW_FLAGS_READER } from './application/ports/seller-offer-review-flags.reader';
import { ChangeCategoryAlwaysReview } from './application/use-cases/change-category-always-review.use-case';
import { ChangeCategoryReviewStop } from './application/use-cases/change-category-review-stop.use-case';
import { ViewCategoryOfferReviewFlags } from './application/use-cases/view-category-offer-review-flags.use-case';
import { ViewSellerReviewStanding } from './application/use-cases/view-seller-review-standing.use-case';
import { OwnReviewStandingController } from './presentation/own-review-standing.controller';
import { OwnReviewStanding } from './application/use-cases/own-review-standing.use-case';
import { CatalogOfferReviewController } from './presentation/offer-review-flags.controller';
import { PhotoCutoutController } from './presentation/photo-cutout.controller';
import { PhotoStudioReprocessController } from './presentation/photo-studio-reprocess.controller';
import { PhotoMarkCheckController } from './presentation/photo-mark-check.controller';
import { CheckPhotoMark } from './application/use-cases/check-photo-mark.use-case';
import { PHOTO_MARK_READER } from './application/ports/photo-mark.reader';
import { SELLER_PHOTO_STUDIO_READER } from './application/ports/seller-photo-studio.reader';
import { AdminSellerPhotoStudioController } from './presentation/admin-seller-photo-studio.controller';
import { AdminSellerPhotoStudioRead } from './application/use-cases/admin-seller-photo-studio.use-case';
import { PhotoStudioSettingsController } from './presentation/photo-studio-settings.controller';
import { OwnPhotoStudioController } from './presentation/own-photo-studio.controller';
import { OwnPhotoStudioQuotaRead } from './application/use-cases/own-photo-studio-quota.use-case';
import { OwnProductImageRemoveBackground } from './application/use-cases/own-product-image-remove-background.use-case';
import { SetPhotoCutout } from './application/use-cases/set-photo-cutout.use-case';
import { ViewPhotoCutout } from './application/use-cases/view-photo-cutout.use-case';
import { SetPhotoStudioSettings } from './application/use-cases/set-photo-studio-settings.use-case';
import { StartPhotoStudioReprocess } from './application/use-cases/start-photo-studio-reprocess.use-case';
import { ViewPhotoStudioReprocess } from './application/use-cases/view-photo-studio-reprocess.use-case';
import { ViewPhotoStudioSettings } from './application/use-cases/view-photo-studio-settings.use-case';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { ExtensionPointRegistry } from '../../platform/extensions';
import { ContentFilter } from '../../platform/content-filter/content-filter';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { CONTENT_LANGUAGES } from '../../platform/languages/content-languages';
import { MARKET_LOCALES } from '../../platform/languages/market-locales';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import {
  ATTRIBUTE_REPOSITORY,
  type AttributeRepository,
} from './application/ports/attribute.repository';
import { ATTRIBUTE_SEED } from './application/ports/attribute-seed';
import { NAMES_ONCE_GIVEN, STARTING_NAMES_SOURCE } from './application/ports/starting-names';
import { CERTIFICATE_WORDS } from './application/ports/certificate-words';
import { STARTING_NAME_FLAGS } from './application/ports/starting-name-flags';
import {
  CATALOG_MARKET_POLICY,
  type CatalogMarketPolicy,
} from './application/ports/catalog-market-policy';
import { CLAIM_TEXT_MATCHER } from './application/ports/claim-text-matcher';
import {
  PRODUCT_REVISION_REPOSITORY,
  type ProductRevisionRepository,
} from './application/ports/product-revision.repository';
import {
  PRODUCT_TYPE_LOOKUP,
  type ProductTypeLookup,
} from './application/ports/product-type-lookup';
import { ALLOWED_PRODUCT_TYPES_READER } from './application/ports/allowed-product-types.reader';
import { OFFER_REPOSITORY } from './application/ports/offer.repository';
import { OFFER_SELL_UNIT_REPOSITORY } from './application/ports/offer-sell-unit.repository';
import { OwnOfferSetSellUnits } from './application/use-cases/own-offer-set-sell-units.use-case';
import { OWN_OFFER_FINDER } from './application/ports/own-offer-finder';
import { CLAIM_EVALUATOR } from './application/ports/claim-evaluator';
import { CATEGORY_PATHS_READER } from './application/ports/category-paths.reader';
import { ClaimQueryBuilder } from './application/tags/claim-query-builder';
import { OwnOfferAddTag } from './application/use-cases/own-offer-add-tag.use-case';
import { OwnOfferRemoveTag } from './application/use-cases/own-offer-remove-tag.use-case';
import {
  SELLER_ELIGIBILITY_READER,
  SELLER_ELIGIBILITY_STATUS_READER,
} from './application/ports/seller-eligibility.reader';
import { SELLER_NAMES_READER } from './application/ports/seller-names.reader';
import { STORE_NAME_SEARCH } from './application/ports/store-name-search';
import { ProductRevisionApprove } from './application/use-cases/product-revision-approve.use-case';
import { ProductRevisionRequestChanges } from './application/use-cases/product-revision-request-changes.use-case';
import { ProductRevisionAdminRead } from './application/use-cases/revision-review-read.use-case';
import { ProductReviewController } from './presentation/product-review.controller';
import { OwnOfferCreateOnPlatformProduct } from './application/use-cases/own-offer-create-on-platform-product.use-case';
import { ReviewQueueBulkDecide } from './application/use-cases/review-queue-bulk-decide.use-case';
import { OfferApprove } from './application/use-cases/offer-approve.use-case';
import { OfferRequestChanges } from './application/use-cases/offer-request-changes.use-case';
import { AdminOfferChangeApprove } from './application/use-cases/admin-offer-change-approve.use-case';
import { AdminOfferChangeRequestChanges } from './application/use-cases/admin-offer-change-request-changes.use-case';
import { AdminOfferChangeReject } from './application/use-cases/admin-offer-change-reject.use-case';
import { AdminOfferChangesList } from './application/use-cases/admin-offer-changes-list.use-case';
import { AdminOfferChangesExport } from './application/use-cases/admin-offer-changes-export.use-case';
import { AdminOfferChangeView } from './application/use-cases/admin-offer-change-view.use-case';
import { OfferReviewStopsView } from './application/use-cases/offer-review-stops-view.use-case';
import { OwnOfferWithdrawChange } from './application/use-cases/own-offer-withdraw-change.use-case';
import { OwnOfferDelete } from './application/use-cases/own-offer-delete.use-case';
import { OwnOfferEdit } from './application/use-cases/own-offer-edit.use-case';
import { OwnOfferSetHandling } from './application/use-cases/own-offer-set-handling.use-case';
import { OwnOfferRecordAttestation } from './application/use-cases/own-offer-record-attestation.use-case';
import { OwnOfferSubmit } from './application/use-cases/own-offer-submit.use-case';
import { OwnOfferSubmitPreview } from './application/use-cases/own-offer-submit-preview.use-case';
import { ReviewQueueList } from './application/use-cases/review-queue-list.use-case';
import { ReviewQueueExport } from './application/use-cases/review-queue-export.use-case';
import { ClaimTermsImpactCount } from './application/use-cases/claim-terms-impact-count.use-case';
import { CLAIM_TERMS_CANDIDATE_MATCHER } from './application/ports/claim-terms-candidate-matcher';
import { CLAIM_TEXT_IMPACT_READER } from './application/ports/claim-text-impact.reader';
import { ClaimTermsImpactCountController } from './presentation/claim-terms-impact-count.controller';
import { AdminCustomVariantLabels } from './application/use-cases/admin-custom-variant-labels.use-case';
import { CUSTOM_VARIANT_LABELS_READER } from './application/ports/custom-variant-labels.reader';
import { AdminCustomVariantLabelsController } from './presentation/admin-custom-variant-labels.controller';
import { AdminProductsList } from './application/use-cases/admin-products-list.use-case';
import { ADMIN_PRODUCTS_READER } from './application/ports/admin-products.reader';
import { ADMIN_VARIANTS_READER } from './application/ports/admin-variants.reader';
import { AdminProductListController } from './presentation/admin-product-list.controller';
import { AdminProductBulkController } from './presentation/admin-product-bulk.controller';
import { AdminProductPause } from './application/use-cases/admin-product-pause.use-case';
import { ProductPauseProbe } from './application/use-cases/product-pause-probe.use-case';
import { ProductDeleteProbe } from './application/use-cases/product-delete-probe.use-case';
import { PlatformProductRetireProbe } from './application/use-cases/platform-product-retire-probe.use-case';
import { BrandEditProbe } from './application/use-cases/brand-edit-probe.use-case';
import { ProductApproveProbe } from './application/use-cases/product-approve-probe.use-case';
import { BusinessActivityEditProbe } from './application/use-cases/business-activity-edit-probe.use-case';
import { TopicManageProbe } from './application/use-cases/topic-manage-probe.use-case';
import { AttributeSuggestionBulkDecide } from './application/use-cases/attribute-suggestion-bulk-decide.use-case';
import { CategoryProposalBulkDecide } from './application/use-cases/category-proposal-bulk-decide.use-case';
import { TopicSuggestionBulkDecide } from './application/use-cases/topic-suggestion-bulk-decide.use-case';
import { VariantRequestBulkDecide } from './application/use-cases/variant-request-bulk-decide.use-case';
import { QueueBulkController } from './presentation/queue-bulk.controller';
import { AttributeEditProbe } from './application/use-cases/attribute-edit-probe.use-case';
import { AttributeRestructureProbe } from './application/use-cases/attribute-restructure-probe.use-case';
import { PlatformProductEditProbe } from './application/use-cases/platform-product-edit-probe.use-case';
import { OwnProductEditProbe } from './application/use-cases/own-product-edit-probe.use-case';
import { IMPORT_FILE_STORE } from './application/ports/import-file-store';
import { CATEGORY_PRODUCT_MOVE_STORE } from './application/ports/category-product-move.store';
import { CategoryMoveProducts } from './application/use-cases/category-move-products.use-case';
import { CategoryMoveProductsProgress } from './application/use-cases/category-move-products-progress.use-case';
import { CategoryMoveProductsRun } from './application/use-cases/category-move-products-run.use-case';
import { runCategoryProductMovesJob } from './presentation/jobs/run-category-product-moves.job';
import { PLATFORM_IMPORT_REPOSITORY } from './application/ports/platform-import.repository';
import {
  IMPORT_PHOTO_STORE,
  PLATFORM_IMPORT_PHOTO_REPOSITORY,
} from './application/ports/platform-import-photo.repository';
import { PlatformImportAddPhoto } from './application/use-cases/platform-import-add-photo.use-case';
import { PlatformImportPhotos } from './application/use-cases/platform-import-photos.use-case';
import { PlatformImportDiscard } from './application/use-cases/platform-import-discard.use-case';
import { PlatformImportResume } from './application/use-cases/platform-import-resume.use-case';
import { PlatformImportStart } from './application/use-cases/platform-import-start.use-case';
import { PlatformImportCheck } from './application/use-cases/platform-import-check.use-case';
import { PlatformImportRead } from './application/use-cases/platform-import-read.use-case';
import { PlatformImportReport } from './application/use-cases/platform-import-report.use-case';
import { PlatformImportTemplate } from './application/use-cases/platform-import-template.use-case';
import { PlatformImportPurge } from './application/use-cases/platform-import-purge.use-case';
import { PlatformImportRowSave } from './application/use-cases/platform-import-row-save.use-case';
import { PlatformImportRowSubmit } from './application/use-cases/platform-import-row-submit.use-case';
import { PlatformImportRun } from './application/use-cases/platform-import-run.use-case';
import { PlatformImportController } from './presentation/platform-import.controller';
import { SellerImportController } from './presentation/seller-import.controller';
import { ownImportRunJob } from './presentation/jobs/own-import-run.job';
import { purgeSellerImportsJob } from './presentation/jobs/purge-seller-imports.job';
import { SELLER_IMPORT_REPOSITORY } from './application/ports/seller-import.repository';
import { SELLER_IMPORT_FACTS_READER } from './application/ports/seller-import-facts.reader';
import { OwnImportAddPhoto } from './application/use-cases/own-import-add-photo.use-case';
import { OwnImportCheck } from './application/use-cases/own-import-check.use-case';
import { OwnImportDiscard } from './application/use-cases/own-import-discard.use-case';
import { OwnImportResume } from './application/use-cases/own-import-resume.use-case';
import { OwnImportStart } from './application/use-cases/own-import-start.use-case';
import { OwnImportPurge } from './application/use-cases/own-import-purge.use-case';
import { OwnImportRead } from './application/use-cases/own-import-read.use-case';
import { OwnImportReport } from './application/use-cases/own-import-report.use-case';
import { OwnImportTemplate } from './application/use-cases/own-import-template.use-case';
import { OwnImportRowCreate } from './application/use-cases/own-import-row-create.use-case';
import { OwnImportRowOfferCreate } from './application/use-cases/own-import-row-offer-create.use-case';
import { OwnImportRowOfferEdit } from './application/use-cases/own-import-row-offer-edit.use-case';
import { OwnImportRowSave } from './application/use-cases/own-import-row-save.use-case';
import { OwnImportRun } from './application/use-cases/own-import-run.use-case';
import { platformImportRunJob } from './presentation/jobs/platform-import-run.job';
import { purgePlatformImportsJob } from './presentation/jobs/purge-platform-imports.job';
import { AdminProductResume } from './application/use-cases/admin-product-resume.use-case';
import { AdminProductWithdraw } from './application/use-cases/admin-product-withdraw.use-case';
import { PlatformProductRetire } from './application/use-cases/platform-product-retire.use-case';
import { AdminProductsBulk } from './application/use-cases/admin-products-bulk.use-case';
import { AdminProductsExport } from './application/use-cases/admin-products-export.use-case';
import { SAVED_FILTER_REPOSITORY } from './application/ports/saved-filter.repository';
import { SELLER_SAVED_FILTER_REPOSITORY } from './application/ports/seller-saved-filter.repository';
import { OwnSavedFilterCreate } from './application/use-cases/own-saved-filter-create.use-case';
import { OwnSavedFilterDelete } from './application/use-cases/own-saved-filter-delete.use-case';
import { OwnSavedFilterShareCheck } from './application/use-cases/own-saved-filter-share-check.use-case';
import { OwnSavedFilterUpdate } from './application/use-cases/own-saved-filter-update.use-case';
import { OwnSavedFiltersList } from './application/use-cases/own-saved-filters-list.use-case';
import { SellerSavedFilterController } from './presentation/seller-saved-filter.controller';
import { SavedFilterCreate } from './application/use-cases/saved-filter-create.use-case';
import { SavedFilterDelete } from './application/use-cases/saved-filter-delete.use-case';
import { SavedFilterShareCheck } from './application/use-cases/saved-filter-share-check.use-case';
import { SavedFilterUpdate } from './application/use-cases/saved-filter-update.use-case';
import { SavedFiltersList } from './application/use-cases/saved-filters-list.use-case';
import { SavedFilterController } from './presentation/saved-filter.controller';
import { CATALOG_AUDIT_ACTIONS } from './domain/audit';
import { OFFER_SEARCH_FACTS_READER } from './application/ports/offer-search-facts.reader';
import { SEARCH_FILTER_READER } from './application/ports/search-filter.reader';
import { SearchFiltersQuery } from './application/use-cases/search-filters.use-case';
import { CATALOG_FILTERS_FACADE } from './contracts/catalog-filters.facade';
import { CatalogFiltersFacadeImplementation } from './presentation/catalog-filters.facade';
import { ACTIVE_OFFER_COUNTS_READER } from './application/ports/active-offer-counts.reader';
import { OFFER_TAX_CATEGORIES_READER } from './application/ports/offer-tax-categories.reader';
import { OFFER_SHIPPING_SAFETY_READER } from './application/ports/offer-shipping-safety.reader';
import { OFFER_PRIMARY_CATEGORIES_READER } from './application/ports/offer-primary-categories.reader';
import { PENDING_PRODUCT_REVISIONS_READER } from './application/ports/pending-product-revisions.reader';
import { ActiveOfferCountsQuery } from './application/use-cases/active-offer-counts.use-case';
import { OfferTaxCategoriesQuery } from './application/use-cases/offer-tax-categories.use-case';
import { OfferShippingSafetyQuery } from './application/use-cases/offer-shipping-safety.use-case';
import { CommissionCategoriesQuery } from './application/use-cases/commission-categories.use-case';
import { CommissionOffersQuery } from './application/use-cases/commission-offers.use-case';
import { COMMISSION_OFFERS_READER } from './application/ports/commission-offers.reader';
import { OfferCategoryPathsQuery } from './application/use-cases/offer-category-paths.use-case';
import { OfferPrimaryCategoriesQuery } from './application/use-cases/offer-primary-categories.use-case';
import { ReadOfferReviewQueue } from './application/use-cases/read-offer-review-queue.use-case';
import { PendingProductRevisionsQuery } from './application/use-cases/pending-product-revisions.use-case';
import { PRODUCT_GROUPS_READER } from './application/ports/product-groups.reader';
import { PRODUCT_LINKING_READER } from './application/ports/product-linking.reader';
import { PUBLISHED_PRODUCT_CARDS_READER } from './application/ports/published-product-cards.reader';
import { PublishedProductCardsQuery } from './application/use-cases/published-product-cards.use-case';
import { ProductGroupsQuery } from './application/use-cases/product-groups.use-case';
import { ProductGroupsSystemQuery } from './application/use-cases/product-groups-system.use-case';
import { ProductsForLinkingQuery } from './application/use-cases/products-for-linking.use-case';
import { SELLER_PRODUCT_OWNERS_READER } from './application/ports/seller-product-owners.reader';
import { SELLERS_WITH_PRODUCTS_READER } from './application/ports/sellers-with-products.reader';
import { SellerProductOwnersQuery } from './application/use-cases/seller-product-owners.use-case';
import { SellersFirstOnSaleQuery } from './application/use-cases/sellers-first-on-sale.use-case';
import { SellersWithProductsQuery } from './application/use-cases/sellers-with-products.use-case';
import {
  CATEGORY_TREE_READER,
  type CategoryTreeReader,
} from './application/ports/category-tree.reader';
import { CategoryTreeQuery } from './application/use-cases/category-tree.use-case';
import { CategoryKeywordsQuery } from './application/use-cases/category-keywords.use-case';
import { CategoryTreeSystemQuery } from './application/use-cases/category-tree-system.use-case';
import { CategorySlugResolveQuery } from './application/use-cases/category-slug-resolve.use-case';
import { PublicCategoryTreeQuery } from './application/use-cases/public-category-tree.use-case';
import { PublicCategoryTreeSystemQuery } from './application/use-cases/public-category-tree-system.use-case';
import { PUBLIC_CATEGORY_READER } from './application/ports/public-category.reader';
import { FOOD_VOCABULARY_READER } from './application/ports/food-vocabulary.reader';
import { PublicFoodVocabularyQuery } from './application/use-cases/public-food-vocabulary.use-case';
import { PublicFoodVocabularyController } from './presentation/public-food-vocabulary.controller';
import { PublicCategoryController } from './presentation/public-category.controller';
import { SELL_UNIT_LABELS_READER } from './application/ports/sell-unit-labels.reader';
import { SellUnitLabelsQuery } from './application/use-cases/sell-unit-labels.use-case';
import { OFFER_NAMES_READER } from './application/ports/offer-names.reader';
import { OfferNamesSystemQuery } from './application/use-cases/offer-names-system.use-case';
import { ON_SALE_SPANS_READER } from './application/ports/on-sale-spans.reader';
import { OFFER_SELL_UNITS_READER } from './application/ports/offer-sell-units.reader';
import { MembershipsModule } from '../memberships';
import { SELLER_PURGE_MARK, SellersModule } from '../sellers';
import { PHOTO_STUDIO_ENTITLEMENTS } from './application/ports/photo-studio-entitlements';
import { PRODUCT_REPOSITORY } from './application/ports/product.repository';
import { RATE_COUNTER_KEYS } from './application/ports/rate-counter-keys';
import { RATE_COUNTER_REPOSITORY } from './application/ports/rate-counter.repository';
import { RATE_COUNTER_WINDOWS } from './application/ports/rate-counter-windows';
import { WORKING_COPY_REPOSITORY } from './application/ports/working-copy.repository';
import { AI_LISTING_SUGGESTION_REPOSITORY } from './application/ports/ai-listing-suggestion.repository';
import { CheckClaimText } from './application/claim-text/check-claim-text.service';
import { FreezeRevision } from './application/revisions/freeze-revision.service';
import { ProductFamilyResolver } from './application/attributes/product-family-resolver';
import { SubmitProduct } from './application/revisions/submit-product.service';
import { SaveDraft } from './application/working-copy/save-draft.service';
import { SaveWorkingCopy } from './application/working-copy/save-working-copy.service';
import { PlatformProductOptions } from './application/use-cases/platform-product-options.use-case';
import { PlatformProductDiscard } from './application/use-cases/platform-product-discard.use-case';
import { PlatformProductRead } from './application/use-cases/platform-product-read.use-case';
import { PlatformProductCreate } from './application/use-cases/platform-product-create.use-case';
import { PlatformProductSaveDraft } from './application/use-cases/platform-product-save-draft.use-case';
import { PlatformProductSubmit } from './application/use-cases/platform-product-submit.use-case';
import { AddSizes } from './application/products/add-sizes.service';
import { PlatformProductAddSizes } from './application/use-cases/platform-product-add-sizes.use-case';
import { PlatformProductAddSizesImpact } from './application/use-cases/platform-product-add-sizes-impact.use-case';
import { OwnProductAddSizes } from './application/use-cases/own-product-add-sizes.use-case';
import { CATALOG_PERMISSIONS } from './contracts/permissions';
import { CATALOG_STEP_UP_ACTIONS } from './contracts/step-up';
import { CATEGORY_SEED } from './application/ports/category-seed';
import { PLATFORM_CATEGORY_REPOSITORY } from './application/ports/platform-category.repository';
import { SeedAttributes } from './application/use-cases/seed-attributes.use-case';
import { AddStartingNames } from './application/use-cases/add-starting-names.use-case';
import { UpgradeCoreGroups } from './application/use-cases/upgrade-core-groups.use-case';
import { OfferSearchFactsQuery } from './application/use-cases/offer-search-facts.use-case';
import { PublishedOfferIdsQuery } from './application/use-cases/published-offer-ids.use-case';
import { OfferSellUnitsSystemQuery } from './application/use-cases/offer-sell-units-system.use-case';
import { OfferSellUnitsQuery } from './application/use-cases/offer-sell-units.use-case';
import { OnSaleSpansSystemQuery } from './application/use-cases/on-sale-spans-system.use-case';
import { OnSaleSpansQuery } from './application/use-cases/on-sale-spans.use-case';
import { SeedCategoryTree } from './application/use-cases/seed-category-tree.use-case';
import { CATALOG_ASSISTANT_FACADE } from './contracts/catalog-assistant.facade';
import { CATALOG_COMMISSION_FACADE } from './contracts/catalog-commission.facade';
import { CatalogCommissionFacadeImplementation } from './presentation/catalog-commission.facade';
import { CATALOG_SELLER_ASSISTANT_FACADE } from './contracts/catalog-seller-assistant.facade';
import { CATALOG_FACADE } from './contracts/catalog.facade';
import { CATALOG_ACTIVITIES_FACADE } from './contracts/catalog-activities.facade';
import { CATALOG_SELLER_OFFERS_FACADE } from './contracts/catalog-seller-offers.facade';
import { CatalogSellerOffersFacadeImplementation } from './presentation/catalog-seller-offers.facade';
import { CATALOG_CULTURES_FACADE } from './contracts/catalog-cultures.facade';
import { CATALOG_FIXED_LISTS } from './contracts/catalog-fixed-lists';
import { CatalogCulturesFacadeImplementation } from './presentation/catalog-cultures.facade';
import { ActiveCulturesQuery } from './application/use-cases/active-cultures.use-case';
import { ActiveCulturesSystemQuery } from './application/use-cases/active-cultures-system.use-case';
import { CulturesByIdsQuery } from './application/use-cases/cultures-by-ids.use-case';
import { CulturesByIdsSystemQuery } from './application/use-cases/cultures-by-ids-system.use-case';
import { OfferCultureVisibility } from './application/use-cases/offer-culture-visibility.use-case';
import { OfferCultureVisibilitySystem } from './application/use-cases/offer-culture-visibility-system.use-case';
import {
  SELLER_CERTIFICATE_TYPES,
  SELLER_MEMBER_CULTURES,
} from './application/ports/culture-visibility-sources';
import { CatalogActivitiesFacadeImplementation } from './presentation/catalog-activities.facade';
import { BusinessActivitiesActiveQuery } from './application/use-cases/business-activities-active.use-case';
import { BusinessActivityLabelsQuery } from './application/use-cases/business-activity-labels.use-case';
import { BusinessActivityReviewChecklistsQuery } from './application/use-cases/business-activity-review-checklists.use-case';
import { CatalogAssistantFacadeImplementation } from './presentation/catalog-assistant.facade';
import { CatalogSellerAssistantFacadeImplementation } from './presentation/catalog-seller-assistant.facade';
import { CATALOG_INDEX_FACADE } from './contracts/catalog-index.facade';
import { CATALOG_EVENTS } from './domain/events';
import {
  PRODUCT_TYPE_POINT,
  isProductTypeHandler,
  type ProductTypeHandler,
} from './domain/product-type-handler';
import { configurableProductType } from './domain/product-types/configurable';
import { simpleProductType } from './domain/product-types/simple';
import { PlatformProductController } from './presentation/platform-product.controller';
import { OfferReviewController } from './presentation/offer-review.controller';
import { OfferPostReviewController } from './presentation/offer-post-review.controller';
import { DietReviewController } from './presentation/diet-review.controller';
import { AdminDietReviewsList } from './application/use-cases/admin-diet-reviews-list.use-case';
import { AdminDietReviewView } from './application/use-cases/admin-diet-review-view.use-case';
import { AdminDietReviewApprove } from './application/use-cases/admin-diet-review-approve.use-case';
import { AdminDietReviewReject } from './application/use-cases/admin-diet-review-reject.use-case';
import { AdminDietReviewsExport } from './application/use-cases/admin-diet-reviews-export.use-case';
import { AdminDietReviewsBulkApprove } from './application/use-cases/admin-diet-reviews-bulk-approve.use-case';
import { DietReviewIntake } from './application/use-cases/diet-review-intake.use-case';
import { FoodVerificationIntake } from './application/use-cases/food-verification-intake.use-case';
import { SendFoodFactsReminders } from './application/use-cases/send-food-facts-reminders.use-case';
import { sendFoodFactsRemindersJob } from './presentation/jobs/send-food-facts-reminders.job';
import { RETENTION_PERIODS } from '../../platform/retention/retention-periods';
import { dietReportRetentionCounterProvider } from './infrastructure/diet-report-retention-counter';
import { PurgeDietReports } from './application/use-cases/purge-diet-reports.use-case';
import { purgeDietReportsJob } from './presentation/jobs/purge-diet-reports.job';
import { SELLER_DRAFTS_READER } from './application/ports/seller-drafts.reader';
import { SELLER_OFFER_TEXTS } from './application/ports/seller-offer-texts';
import { PurgeSellerDrafts } from './application/use-cases/purge-seller-drafts.use-case';
import { SellerDraftWorkQuery } from './application/use-cases/seller-draft-work.use-case';
import {
  CATALOG_SELLER_DRAFTS_FACADE,
  type CatalogSellerDraftsFacade,
} from './contracts/catalog-seller-drafts.facade';
import { sellerFilePurgedSubscriptions } from './presentation/subscribers/seller-file-purged.subscriptions';
import { ForgetDietReporter } from './application/use-cases/forget-diet-reporter.use-case';
import {
  CATALOG_PRIVACY_FACADE,
  type CatalogPrivacyFacade,
} from './contracts/catalog-privacy.facade';
import { OwnFoodVerification } from './application/use-cases/own-food-verification.use-case';
import { OwnFoodFactsConfirm } from './application/use-cases/own-food-facts-confirm.use-case';
import { PlatformFoodVerification } from './application/use-cases/platform-food-verification.use-case';
import { PlatformFoodFactsConfirm } from './application/use-cases/platform-food-facts-confirm.use-case';
import {
  OwnFoodVerificationController,
  PlatformFoodVerificationController,
} from './presentation/food-verification.controller';
import { dietReviewSubscriptions } from './presentation/subscribers/diet-review.subscriptions';
import {
  FOOD_VERIFICATION_REPOSITORY,
  DIET_REPORT_REPOSITORY,
  DIET_REVIEW_REPOSITORY,
  DIET_REVIEW_SAMPLER,
  DIET_REVIEW_SOURCE_READER,
} from './application/ports/diet-review';
import {
  OFFER_POST_REVIEW_REPOSITORY,
  OFFER_POST_REVIEW_SAMPLER,
} from './application/ports/offer-post-review';
import { OfferPostReviewRefer } from './application/use-cases/offer-post-review-refer.use-case';
import { AdminOfferPostReviewsList } from './application/use-cases/admin-offer-post-reviews-list.use-case';
import { AdminOfferPostReviewsExport } from './application/use-cases/admin-offer-post-reviews-export.use-case';
import { AdminOfferPostReviewView } from './application/use-cases/admin-offer-post-review-view.use-case';
import { AdminOfferPostReviewApprove } from './application/use-cases/offer-post-review-approve.use-case';
import { AdminOfferPostReviewTakeDown } from './application/use-cases/offer-post-review-take-down.use-case';
import { AdminOfferPostReviewsBulkApprove } from './application/use-cases/offer-post-reviews-bulk-approve.use-case';
import { OwnOfferController } from './presentation/own-offer.controller';
import { OwnOffersExport } from './application/use-cases/own-offers-export.use-case';
import { OwnProductsExport } from './application/use-cases/own-products-export.use-case';
import { OwnProductsList } from './application/use-cases/own-products-list.use-case';
import { OwnProductRead } from './application/use-cases/own-product-read.use-case';
import { OwnOffersList } from './application/use-cases/own-offers-list.use-case';
import { OwnOfferReadSellUnits } from './application/use-cases/own-offer-read-sell-units.use-case';
import { PRODUCT_SELL_UNIT_FACTS_READER } from './application/ports/product-sell-unit-facts.reader';
import { OwnOfferRead } from './application/use-cases/own-offer-read.use-case';
import { OWN_CATALOG_READER } from './application/ports/own-catalog.reader';
import {
  PRODUCT_IMAGE_REPOSITORY,
  type ProductImageRepository,
} from './application/ports/product-image.repository';
import { IMAGE_PROCESSOR } from './application/ports/image-processor';
import {
  PHOTO_STUDIO_REPOSITORY,
  STUDIO_PRIORITY,
} from './application/ports/photo-studio.repository';
import { CUTOUT_ENGINE } from '../../platform/images/cutout-engine';
import {
  PHOTO_STUDIO_JOB_STORE,
  PHOTO_STUDIO_RUN_LIMITS,
} from './application/ports/photo-studio-job.store';
import {
  IMPORT_FILE_PARSERS,
  type ImportFileParsers,
} from './application/ports/import-file-parsers';
import { SHEET_WRITER } from '../../platform/list-export/sheet-writer';
import { OBJECT_STORE } from '../../platform/storage/object-store';
import { TAG_REEVALUATION_REQUESTS } from './application/ports/tag-reevaluation-requests';
import { TAG_SELECTION_READER } from './application/ports/tag-selection.reader';
import { OwnOfferRemoveSuspendedTag } from './application/use-cases/own-offer-remove-suspended-tag.use-case';
import { ReconcileTags } from './application/use-cases/reconcile-tags.use-case';
import { ReevaluateFromCertification } from './application/use-cases/reevaluate-from-certification.use-case';
import { reconcileTagsJob } from './presentation/jobs/reconcile-tags.job';
import { certificationSubscriptions } from './presentation/subscribers/certification.subscriptions';
import { certificateExpiryNoticeSubscriptions } from './presentation/subscribers/certificate-expiry-notice.subscriptions';
import { WarnOfferOwnersOfExpiry } from './application/use-cases/warn-offer-owners-of-expiry.use-case';
import { SendOfferOwnerNotices } from './application/use-cases/send-offer-owner-notices.use-case';
import { OFFER_OWNER_NOTICES } from './application/ports/offer-owner-notice.repository';
import { sendOfferOwnerNoticesJob } from './presentation/jobs/send-offer-owner-notices.job';
import {
  OFFER_OWNER_CONTACT,
  OFFER_OWNER_MAIL_SETTINGS,
  type OfferOwnerContact,
  type OfferOwnerMailSettings,
} from './application/ports/offer-owner-notices';
import {
  ConfigOfferOwnerMailSettings,
  IdentityOfferOwnerContact,
} from './infrastructure/offer-owner-notices';
import { CHANGE_ACTOR_SOURCE } from '../../platform/audit/change-trail';
import {
  changeActorSourceOf,
  IDENTITY_FACADE,
  IdentityModule,
  type IdentityFacade,
} from '../identity';
import { MAIL_TRANSPORT } from '../../platform/mail/mail-transport';
import { MAIL_TEXTS } from '../../platform/mail/texts/mail-texts-in-force';
import { MissingDetailsEmailSellers } from './application/use-cases/missing-details-email-sellers.use-case';
import { SendMissingDetailsEmails } from './application/use-cases/send-missing-details-emails.use-case';
import { sendMissingDetailsEmailsJob } from './presentation/jobs/send-missing-details-emails.job';
import { MISSING_DETAILS_EMAIL_STORE } from './application/ports/missing-details-email.store';
import {
  MISSING_DETAILS_MAIL_SETTINGS,
  type MissingDetailsMailSettings,
} from './application/ports/missing-details-mail-settings';
import { ConfigMissingDetailsMailSettings } from './infrastructure/offer-owner-notices';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OwnProductImageUpload } from './application/use-cases/own-product-image-upload.use-case';
import { OwnProductImageList } from './application/use-cases/own-product-image-list.use-case';
import { OwnProductImageRead } from './application/use-cases/own-product-image-read.use-case';
import { OwnProductImageStudioChoice } from './application/use-cases/own-product-image-studio-choice.use-case';
import { PlatformProductImageStudioChoice } from './application/use-cases/platform-product-image-studio-choice.use-case';
import { OwnProductImageDelete } from './application/use-cases/own-product-image-delete.use-case';
import { ProductImageController } from './presentation/product-image.controller';
import { ProductImageReviewController } from './presentation/product-image-review.controller';
import { ProductImageAdminRead } from './application/use-cases/product-image-admin-read.use-case';
import { PlatformProductImageDelete } from './application/use-cases/platform-product-image-delete.use-case';
import { PlatformProductImageList } from './application/use-cases/platform-product-image-list.use-case';
import { PlatformProductImageUpload } from './application/use-cases/platform-product-image-upload.use-case';
import { PlatformProductImageController } from './presentation/platform-product-image.controller';
import { ProductImageForceOriginal } from './application/use-cases/product-image-force-original.use-case';
import { ProductImageLooksFine } from './application/use-cases/product-image-looks-fine.use-case';
import { ProductImageStudioReprocess } from './application/use-cases/product-image-studio-reprocess.use-case';
import { ProductImageTakeDown } from './application/use-cases/product-image-take-down.use-case';
import { ProductRevisionImageList } from './application/use-cases/product-revision-image-list.use-case';
import { ReprocessImageFormats } from './application/use-cases/reprocess-image-formats.use-case';
import { ReprocessPhotoStudio } from './application/use-cases/reprocess-photo-studio.use-case';
import { RunPhotoStudioJob } from './application/use-cases/run-photo-studio-job.use-case';
import { runPhotoStudioJobJob } from './presentation/jobs/run-photo-studio-job.job';
import { SweepOrphanImageFiles } from './application/use-cases/sweep-orphan-image-files.use-case';
import { SweepOrphanImages } from './application/use-cases/sweep-orphan-images.use-case';
import { sweepOrphanImageFilesJob } from './presentation/jobs/sweep-orphan-image-files.job';
import { sweepOrphanImagesJob } from './presentation/jobs/sweep-orphan-images.job';
import { ReevaluateTags } from './application/use-cases/reevaluate-tags.use-case';
import { OfferBadgesQuery } from './application/use-cases/offer-badges.use-case';
import { DietFactsQuery } from './application/use-cases/diet-facts.use-case';
import { DietFactsSystemQuery } from './application/use-cases/diet-facts-system.use-case';
import {
  DIET_FACTS_READER,
  FOOD_BUYER_DISPLAY_READER,
  FOOD_THRESHOLDS_READER,
  HANDLED_ALLERGENS_READER,
} from './application/ports/diet-facts';
import { PublicFoodFactsQuery } from './application/use-cases/public-food-facts.use-case';
import { PublicFoodFactsController } from './presentation/public-food-facts.controller';
import { ReportDietMistake } from './application/use-cases/report-diet-mistake.use-case';
import { DietReportController } from './presentation/diet-report.controller';
import { OfferListingsQuery } from './application/use-cases/offer-listings.use-case';
import { OfferListingsSystemQuery } from './application/use-cases/offer-listings-system.use-case';
import { OFFER_LISTINGS_READER } from './application/ports/offer-listings.reader';
import { PublishedProductQuery } from './application/use-cases/published-product.use-case';
import { PUBLISHED_PRODUCT_READER } from './application/ports/published-product.reader';
import { VARIANT_GTIN_REGISTRY } from './application/ports/variant-gtin.registry';
import { PUBLISHED_IMAGES_READER } from './application/ports/published-images.reader';
import { PublishedProductImagesQuery } from './application/use-cases/published-product-images.use-case';
import { PublishedImageRead } from './application/use-cases/published-image-read.use-case';
import { PublicProductImageController } from './presentation/public-product-image.controller';
import { reevaluateTagsJob } from './presentation/jobs/reevaluate-tags.job';
import { OwnProductController } from './presentation/own-product.controller';
import { OwnTopicController } from './presentation/own-topic.controller';
import { OwnTopicList } from './application/use-cases/own-topic-list.use-case';
import { SELLER_DRAFTING_READER } from './application/ports/seller-drafting.reader';
import { OwnProductDelete } from './application/use-cases/own-product-delete.use-case';
import { OwnProductCreate } from './application/use-cases/own-product-create.use-case';
import { OwnBusinessActivities } from './application/use-cases/own-business-activities.use-case';
import { OwnCategoryPicker } from './application/use-cases/own-category-picker.use-case';
import { OwnPlatformProductSearch } from './application/use-cases/own-platform-product-search.use-case';
import { PLATFORM_PRODUCT_SEARCH_READER } from './application/ports/platform-product-search.reader';
import { SellerCategoryScope } from './application/business-activities/allowed-category-ids';
import { SELLER_ACTIVITY_READER } from './application/ports/seller-activity.reader';
import { SELLER_REVIEW_ACTIVITIES_READER } from './application/ports/seller-review-activities.reader';
import { OFFER_REVIEW_CHECKLIST_STORE } from './application/ports/offer-review-checklist.store';
import { OfferReviewChecklistRead } from './application/use-cases/offer-review-checklist-read.use-case';
import { PlatformCategoryPicker } from './application/use-cases/platform-category-picker.use-case';
import { OwnProductOptions } from './application/use-cases/own-product-options.use-case';
import { OwnProductSaveDraft } from './application/use-cases/own-product-save-draft.use-case';
import { OwnProductSetOwnBrand } from './application/use-cases/own-product-set-own-brand.use-case';
import { OwnProductSubmit } from './application/use-cases/own-product-submit.use-case';
import { BRAND_ASSIGNER } from './application/ports/brand-assigner';
import { BRAND_READER } from './application/ports/brand.reader';
import { BRAND_REPOSITORY } from './application/ports/brand.repository';
import { BRAND_MERGE_STORE } from './application/ports/brand-merge.store';
import { BrandApprove } from './application/use-cases/brand-approve.use-case';
import { BrandArchive } from './application/use-cases/brand-archive.use-case';
import { BUSINESS_ACTIVITY_READER } from './application/ports/business-activity.reader';
import { BUSINESS_ACTIVITY_REPOSITORY } from './application/ports/business-activity.repository';
import { SELLER_CATEGORY_EXCEPTION_REPOSITORY } from './application/ports/seller-category-exception.repository';
import { BusinessActivityCreate } from './application/use-cases/business-activity-create.use-case';
import { BusinessActivityEdit } from './application/use-cases/business-activity-edit.use-case';
import { BusinessActivityBulk } from './application/use-cases/business-activity-bulk.use-case';
import { BusinessActivityImpact } from './application/use-cases/business-activity-impact.use-case';
import { BusinessActivityReach } from './application/use-cases/business-activity-reach.use-case';
import { BusinessActivityCategoryTree } from './application/use-cases/business-activity-category-tree.use-case';
import { BusinessActivityRevisionList } from './application/use-cases/business-activity-revision-list.use-case';
import { SellerCategoryExceptionAdd } from './application/use-cases/seller-category-exception-add.use-case';
import { SellerCategoryExceptionList } from './application/use-cases/seller-category-exception-list.use-case';
import { SellerCategoryExceptionRemove } from './application/use-cases/seller-category-exception-remove.use-case';
import { BusinessActivityActivate } from './application/use-cases/business-activity-activate.use-case';
import { BusinessActivityDeactivate } from './application/use-cases/business-activity-deactivate.use-case';
import { BusinessActivityDelete } from './application/use-cases/business-activity-delete.use-case';
import { BusinessActivityGet } from './application/use-cases/business-activity-get.use-case';
import { BusinessActivityList } from './application/use-cases/business-activity-list.use-case';
import { CULTURE_READER } from './application/ports/culture.reader';
import { CULTURE_REPOSITORY } from './application/ports/culture.repository';
import { CULTURE_SEED } from './application/ports/culture-seed';
import { CultureCreate } from './application/use-cases/culture-create.use-case';
import { CultureEdit } from './application/use-cases/culture-edit.use-case';
import { CultureGet } from './application/use-cases/culture-get.use-case';
import { CultureList } from './application/use-cases/culture-list.use-case';
import { CultureCategoryMarks } from './application/use-cases/culture-category-marks.use-case';
import { CultureCategoryMarkSet } from './application/use-cases/culture-category-mark-set.use-case';
import { CultureCategoryMarkClear } from './application/use-cases/culture-category-mark-clear.use-case';
import { SeedCultures } from './application/use-cases/seed-cultures.use-case';
import { CultureAdminController } from './presentation/culture-admin.controller';
import { seedCulturesJob } from './presentation/jobs/seed-cultures.job';
import { BusinessActivityAdminController } from './presentation/business-activity-admin.controller';
import { SellerCategoryExceptionAdminController } from './presentation/seller-category-exception-admin.controller';
import { TOPIC_READER, type TopicReader } from './application/ports/topic.reader';
import { TOPIC_REPOSITORY } from './application/ports/topic.repository';
import { TopicCreate } from './application/use-cases/topic-create.use-case';
import { TopicEdit } from './application/use-cases/topic-edit.use-case';
import { TopicGet } from './application/use-cases/topic-get.use-case';
import { TopicList } from './application/use-cases/topic-list.use-case';
import { TopicAdminController } from './presentation/topic-admin.controller';
import { BrandCreate } from './application/use-cases/brand-create.use-case';
import { BrandEdit } from './application/use-cases/brand-edit.use-case';
import { BrandAliasesSet } from './application/use-cases/brand-aliases-set.use-case';
import { BrandGet } from './application/use-cases/brand-get.use-case';
import { BrandHistory } from './application/use-cases/brand-history.use-case';
import { BrandImageUpload } from './application/use-cases/brand-image-upload.use-case';
import { BrandImageView } from './application/use-cases/brand-image-view.use-case';
import { BrandLanguages } from './application/use-cases/brand-languages.use-case';
import { BrandPageSave } from './application/use-cases/brand-page-save.use-case';
import { BrandList } from './application/use-cases/brand-list.use-case';
import { BrandExport } from './application/use-cases/brand-export.use-case';
import { BrandMerge } from './application/use-cases/brand-merge.use-case';
import { BrandArchiveImpact } from './application/use-cases/brand-archive-impact.use-case';
import { BrandRestore } from './application/use-cases/brand-restore.use-case';
import { BrandSimilar } from './application/use-cases/brand-similar.use-case';
import { ReleaseArchivedBrandProducts } from './application/use-cases/release-archived-brand-products.use-case';
import { BrandMergeUndo } from './application/use-cases/brand-merge-undo.use-case';
import { BRAND_CONTENT_USES } from './contracts/brand-content-uses';
import { ContentUsesRegistry } from './infrastructure/brand-content-uses-registry';
import { BrandMergeImpact } from './application/use-cases/brand-merge-impact.use-case';
import { BrandMerges } from './application/use-cases/brand-merges.use-case';
import { PurgeBrandMergeMoves } from './application/use-cases/purge-brand-merge-moves.use-case';
import { SendBrandMergeNotices } from './application/use-cases/send-brand-merge-notices.use-case';
import {
  purgeBrandMergeMovesJob,
  sendBrandMergeNoticesJob,
} from './presentation/jobs/brand-merge-housekeeping.jobs';
import { releaseArchivedBrandProductsJob } from './presentation/jobs/brand-release-products.job';
import { BrandBulk } from './application/use-cases/brand-bulk.use-case';
import { BrandMergeQueueDismiss } from './application/use-cases/brand-merge-queue-dismiss.use-case';
import { UnlinkedBrandNameLink } from './application/use-cases/unlinked-brand-name-link.use-case';
import { UnlinkedBrandNamesExport } from './application/use-cases/unlinked-brand-names-export.use-case';
import { UnlinkedBrandNamesIgnore } from './application/use-cases/unlinked-brand-names-ignore.use-case';
import { UnlinkedBrandNamesList } from './application/use-cases/unlinked-brand-names-list.use-case';
import { BrandMergeQueueList } from './application/use-cases/brand-merge-queue-list.use-case';
import { OwnBrandPropose } from './application/use-cases/own-brand-propose.use-case';
import { BrandProductIdsQuery } from './application/use-cases/brand-product-ids.use-case';
import { ShowcaseBrandsQuery } from './application/use-cases/showcase-brands.use-case';
import { ShowcaseBrandsSystemQuery } from './application/use-cases/showcase-brands-system.use-case';
import { PublicBrandQuery } from './application/use-cases/public-brand.use-case';
import { PublicBrandsAzQuery } from './application/use-cases/public-brands-az.use-case';
import { PublicPhotoTileQuery } from './application/use-cases/public-photo-tile.use-case';
import { PublicPhotoTileController } from './presentation/public-photo-tile.controller';
import { BrandAdminController } from './presentation/brand-admin.controller';
import { UnlinkedBrandNamesController } from './presentation/unlinked-brand-names.controller';
import {
  AdminBrandPickerController,
  OwnBrandPickerController,
} from './presentation/brand-picker.controller';
import { AdminBrandPick } from './application/use-cases/admin-brand-pick.use-case';
import { OwnBrandPick } from './application/use-cases/own-brand-pick.use-case';
import { OwnBrandProposals } from './application/use-cases/own-brand-proposals.use-case';
import { BRAND_PICKER } from './application/ports/brand-picker';
import { AttributeAdminController } from './presentation/attribute-admin.controller';
import { AttributeRelaxationController } from './presentation/attribute-relaxation.controller';
import { OwnAttributeSuggestionsList } from './application/use-cases/own-attribute-suggestions-list.use-case';
import { OwnAttributeValueSuggest } from './application/use-cases/own-attribute-value-suggest.use-case';
import { AttributeSuggestionList } from './application/use-cases/attribute-suggestion-list.use-case';
import { AttributeSuggestionApprove } from './application/use-cases/attribute-suggestion-approve.use-case';
import { AttributeSuggestionMap } from './application/use-cases/attribute-suggestion-map.use-case';
import { AttributeSuggestionReject } from './application/use-cases/attribute-suggestion-reject.use-case';
import { OwnTopicSuggest } from './application/use-cases/own-topic-suggest.use-case';
import { OwnTopicSuggestionsList } from './application/use-cases/own-topic-suggestions-list.use-case';
import { TopicSuggestionList } from './application/use-cases/topic-suggestion-list.use-case';
import { TopicSuggestionApprove } from './application/use-cases/topic-suggestion-approve.use-case';
import { TopicSuggestionMap } from './application/use-cases/topic-suggestion-map.use-case';
import { TopicSuggestionReject } from './application/use-cases/topic-suggestion-reject.use-case';
import { SendTopicSuggestionNotices } from './application/use-cases/send-topic-suggestion-notices.use-case';
import { sendTopicSuggestionNoticesJob } from './presentation/jobs/send-topic-suggestion-notices.job';
import { TopicSuggestionController } from './presentation/topic-suggestion.controller';
import {
  OwnTopicSuggestController,
  OwnTopicSuggestionsController,
} from './presentation/own-topic-suggestion.controller';
import { TOPIC_SUGGESTION_STORE } from './application/ports/topic-suggestion.store';
import { SendAttributeSuggestionNotices } from './application/use-cases/send-attribute-suggestion-notices.use-case';
import { SendBrandProposalMail } from './application/use-cases/send-brand-proposal-mail.use-case';
import { brandProposalMailSubscriptions } from './presentation/subscribers/brand-proposal-mail.subscriptions';
import { sendAttributeSuggestionNoticesJob } from './presentation/jobs/send-attribute-suggestion-notices.job';
import { AttributeSuggestionController } from './presentation/attribute-suggestion.controller';
import { VARIANT_REQUEST_STORE } from './application/ports/variant-request.store';
import { OwnVariantRequestCreate } from './application/use-cases/own-variant-request-create.use-case';
import { OwnVariantRequestsList } from './application/use-cases/own-variant-requests-list.use-case';
import { VariantRequestApprove } from './application/use-cases/variant-request-approve.use-case';
import { VariantRequestDecline } from './application/use-cases/variant-request-decline.use-case';
import { VariantRequestList } from './application/use-cases/variant-request-list.use-case';
import { VariantRequestMap } from './application/use-cases/variant-request-map.use-case';
import { SendVariantRequestNotices } from './application/use-cases/send-variant-request-notices.use-case';
import { sendVariantRequestNoticesJob } from './presentation/jobs/send-variant-request-notices.job';
import {
  OwnVariantRequestController,
  OwnVariantRequestsController,
  VariantRequestController,
} from './presentation/variant-request.controller';
import {
  OwnAttributeSuggestionController,
  OwnAttributeSuggestionsController,
} from './presentation/own-attribute-suggestion.controller';
import {
  ATTRIBUTE_VALUE_SUGGESTION_STORE,
  type AttributeValueSuggestionStore,
} from './application/ports/attribute-value-suggestion.store';
import { AttributeDefinitionCreate } from './application/use-cases/attribute-definition-create.use-case';
import { AttributeDefinitionEdit } from './application/use-cases/attribute-definition-edit.use-case';
import { AttributeDefinitionDiscard } from './application/use-cases/attribute-definition-discard.use-case';
import { AttributeDefinitionPublish } from './application/use-cases/attribute-definition-publish.use-case';
import { AttributeRelaxationRequestCreate } from './application/use-cases/attribute-relaxation-request.use-case';
import { AttributeRelaxationConfirm } from './application/use-cases/attribute-relaxation-confirm.use-case';
import { AttributeRelaxationCancel } from './application/use-cases/attribute-relaxation-cancel.use-case';
import { AttributeArchiveRequestListOpen } from './application/use-cases/attribute-archive-request-list-open.use-case';
import { AttributeRelaxationListOpen } from './application/use-cases/attribute-relaxation-list-open.use-case';
import { ExpireRelaxationRequests } from './application/use-cases/expire-relaxation-requests.use-case';
import { expireRelaxationRequestsJob } from './presentation/jobs/expire-relaxation-requests.job';
import { ATTRIBUTE_RELAXATION_STORE } from './application/ports/attribute-relaxation.store';
import { ATTRIBUTE_DEFINITION_STORE } from './application/ports/attribute-definition.store';
import { FEATURE_SET_STORE } from './application/ports/feature-set.store';
import { FeatureSetCreate } from './application/use-cases/feature-set-create.use-case';
import { FeatureSetEdit } from './application/use-cases/feature-set-edit.use-case';
import { CategoryAttributeLinksSet } from './application/use-cases/category-attribute-links-set.use-case';
import { CategoryAttributeLinksGet } from './application/use-cases/category-attribute-links-get.use-case';
import { CATEGORY_ATTRIBUTE_LINK_STORE } from './application/ports/category-attribute-link.store';
import { CULTURE_MEMBERS } from './application/ports/culture-members';
import { CLAIM_TERM_LOCALES } from './application/ports/claim-term-locales';
import { SELLER_CATEGORY_STORE } from './application/ports/seller-category.store';
import {
  CATEGORY_PROPOSAL_CAPABILITY,
  CATEGORY_PROPOSAL_POLICY,
} from './application/ports/category-proposal-capability';
import { OwnCategoryPropose } from './application/use-cases/own-category-propose.use-case';
import { OwnCategoryProposalCancel } from './application/use-cases/own-category-proposal-cancel.use-case';
import { OwnCategoryProposalsList } from './application/use-cases/own-category-proposals-list.use-case';
import { CategoryProposalList } from './application/use-cases/category-proposal-list.use-case';
import { CategoryProposalApprove } from './application/use-cases/category-proposal-approve.use-case';
import { CategoryProposalReject } from './application/use-cases/category-proposal-reject.use-case';
import { SellerCategoryAdminList } from './application/use-cases/seller-category-admin-list.use-case';
import { SellerCategoryPromote } from './application/use-cases/seller-category-promote.use-case';
import { SellerCategoryMerge } from './application/use-cases/seller-category-merge.use-case';
import { OwnOfferSetShelf } from './application/use-cases/own-offer-set-shelf.use-case';
import { CancelPendingProposals } from './application/use-cases/cancel-pending-proposals.use-case';
import { sellerCategoryProposalSubscriptions } from './presentation/subscribers/seller-category-proposals.subscriptions';
import { OwnCategoryProposalController } from './presentation/own-category-proposal.controller';
import { CategoryProposalAdminController } from './presentation/category-proposal-admin.controller';
import { AttributeAdminGet } from './application/use-cases/attribute-admin-get.use-case';
import { AttributeChangeExport } from './application/use-cases/attribute-change-export.use-case';
import { AttributeChangeList } from './application/use-cases/attribute-change-list.use-case';
import { AttributeRevisionChanges } from './application/use-cases/attribute-revision-changes.use-case';
import { AttributeRevisionList } from './application/use-cases/attribute-revision-list.use-case';
import { AttributeAdminList } from './application/use-cases/attribute-admin-list.use-case';
import { FeatureSetAdminGet } from './application/use-cases/feature-set-admin-get.use-case';
import { FeatureSetAdminList } from './application/use-cases/feature-set-admin-list.use-case';
import { ATTRIBUTE_ADMIN_READER } from './application/ports/attribute-admin.reader';
import { ATTRIBUTE_IMPACT_READER } from './application/ports/attribute-impact.reader';
import { AttributeImpactGet } from './application/use-cases/attribute-impact-get.use-case';
import { AttributeConvert } from './application/use-cases/attribute-convert.use-case';
import { AttributeMerge } from './application/use-cases/attribute-merge.use-case';
import { AttributeValuesMerge } from './application/use-cases/attribute-values-merge.use-case';
import { AttributeArchive } from './application/use-cases/attribute-archive.use-case';
import { AttributeArchiveRequestCreate } from './application/use-cases/attribute-archive-request.use-case';
import { AttributeArchiveConfirm } from './application/use-cases/attribute-archive-confirm.use-case';
import { AttributeRestructureController } from './presentation/attribute-restructure.controller';
import { PRODUCT_DETAILS_GAP_READER } from './application/ports/product-details-gap.reader';
import { ProductsMissingDetailsList } from './application/use-cases/products-missing-details-list.use-case';
import { ProductsMissingDetailsExport } from './application/use-cases/products-missing-details-export.use-case';
import { ADMIN_CATEGORY_READER } from './application/ports/admin-category.reader';
import { CATEGORY_HISTORY_READER } from './application/ports/category-history.reader';
import { PRODUCT_REVISION_HISTORY_READER } from './application/ports/product-revision-history.reader';
import { OwnProductRevisionHistory } from './application/use-cases/own-product-revision-history.use-case';
import { ProductRevisionHistoryAdmin } from './application/use-cases/product-revision-history.use-case';
import { CategoryChangeExport } from './application/use-cases/category-change-export.use-case';
import { CategoryChangeList } from './application/use-cases/category-change-list.use-case';
import { CategoryRevisionList } from './application/use-cases/category-revision-list.use-case';
import { CATEGORY_EDIT_STORE } from './application/ports/category-edit.store';
import { BRAND_IMAGE_PROCESSOR } from './application/ports/brand-image-processor';
import { BRAND_IMAGE_STORE } from './application/ports/brand-image.store';
import { UNLINKED_BRAND_NAMES_STORE } from './application/ports/unlinked-brand-names.store';
import { CATEGORY_IMAGE_STORE } from './application/ports/category-image.store';
import {
  AGE_RULE_REGIONS,
  CATEGORY_AGE_RULE_STORE,
} from './application/ports/category-age-rule.store';
import { CATEGORY_ALLERGEN_PRESET_STORE } from './application/ports/category-allergen-preset.store';
import {
  CATEGORY_TAX_RULE_STORE,
  type CategoryTaxRuleStore,
} from './application/ports/category-tax-rule.store';
import { PRODUCT_LINKS_STORE } from './application/ports/product-links.store';
import { ProductLinksRead } from './application/use-cases/product-links-read.use-case';
import { PRODUCT_TAX_ACCEPTANCE_STORE } from './application/ports/product-tax-acceptance.store';
import { PRODUCT_TAX_CORRECTION_STORE } from './application/ports/product-tax-correction.store';
import { ProductTaxCorrectionConfirm } from './application/use-cases/product-tax-correction-confirm.use-case';
import { ProductTaxCorrectionDraft } from './application/use-cases/product-tax-correction-draft.use-case';
import { ProductTaxCorrectionOptions } from './application/use-cases/product-tax-correction-options.use-case';
import { ProductTaxCorrectionRead } from './application/use-cases/product-tax-correction-read.use-case';
import { ProductTaxCorrectionsRun } from './application/use-cases/product-tax-corrections-run.use-case';
import { runProductTaxCorrectionsJob } from './presentation/jobs/run-product-tax-corrections.job';
import { AdminProductTaxCorrectionController } from './presentation/product-tax-correction.controller';
import { ProductTaxDifferenceAccept } from './application/use-cases/product-tax-difference-accept.use-case';
import { ProductTaxDifferenceReopen } from './application/use-cases/product-tax-difference-reopen.use-case';
import { ProductTaxReadiness } from './application/use-cases/product-tax-readiness.use-case';
import { AdminProductTaxDifferenceController } from './presentation/product-tax-difference.controller';
import { ProductLinksSet } from './application/use-cases/product-links-set.use-case';
import { PickedProductsQuery } from './application/use-cases/picked-products.use-case';
import { PickedProductsSystemQuery } from './application/use-cases/picked-products-system.use-case';
import { AdminProductLinksController } from './presentation/product-links.controller';
import { CategoryAllergenPresetRead } from './application/use-cases/category-allergen-preset-read.use-case';
import { CategoryAllergenPresetSet } from './application/use-cases/category-allergen-preset-set.use-case';
import { CategoryMoveTaxDraft } from './application/use-cases/category-move-tax-draft.use-case';
import { CategoryTaxManageProbe } from './application/use-cases/category-tax-manage-probe.use-case';
import { CategoryTaxRuleDraft } from './application/use-cases/category-tax-rule-draft.use-case';
import { CategoryTaxReadiness } from './application/use-cases/category-tax-readiness.use-case';
import { TAX_SECOND_ADMIN } from './application/ports/tax-second-admin';
import { CategoryTaxRuleHistory } from './application/use-cases/category-tax-rule-history.use-case';
import { CategoryTaxRuleRead } from './application/use-cases/category-tax-rule-read.use-case';
import { CategoryTaxRuleSet } from './application/use-cases/category-tax-rule-set.use-case';
import {
  AdminCategoryTaxReadinessController,
  AdminCategoryTaxRuleController,
} from './presentation/category-tax-rule.controller';
import { OwnCategoryAllergenPresets } from './application/use-cases/own-category-allergen-presets.use-case';
import {
  AdminCategoryAllergenPresetController,
  FoodCategoryPresetsController,
} from './presentation/food-category-presets.controller';
import { PublicCategoryImageView } from './application/use-cases/public-category-image.use-case';
import { CategoryImageRead } from './application/use-cases/category-image-read.use-case';
import { CategoryImageRemove } from './application/use-cases/category-image-remove.use-case';
import { CategoryImageSet } from './application/use-cases/category-image-set.use-case';
import { CategoryAgeRuleRemove } from './application/use-cases/category-age-rule-remove.use-case';
import { CategoryAgeRuleSet } from './application/use-cases/category-age-rule-set.use-case';
import { CategoryAgeRulesRead } from './application/use-cases/category-age-rules-read.use-case';
import { CategoryCreate } from './application/use-cases/category-create.use-case';
import { CategoryEditDetails } from './application/use-cases/category-edit-details.use-case';
import { CategoryReorder } from './application/use-cases/category-reorder.use-case';
import { CategoryHide } from './application/use-cases/category-hide.use-case';
import { CategoryMove } from './application/use-cases/category-move.use-case';
import { CategoryMerge } from './application/use-cases/category-merge.use-case';
import { CategoryArchive } from './application/use-cases/category-archive.use-case';
import { ReportRetiredCategories } from './application/use-cases/report-retired-categories.use-case';
import { categoryRetirementSubscriptions } from './presentation/subscribers/category-retirement.subscriptions';
import { CATEGORY_RESTRUCTURE_STORE } from './application/ports/category-edit.store';
import { CATEGORY_RETIREMENT_CHECK } from './application/ports/category-retirement-check';
import { CategoryShow } from './application/use-cases/category-show.use-case';
import { CategoryChangeSlug } from './application/use-cases/category-change-slug.use-case';
import { CategoryDiscard } from './application/use-cases/category-discard.use-case';
import type { CategoryActionProbes } from './application/categories/category-admin-views';
import { CategoryEditProbe } from './application/use-cases/category-edit-probe.use-case';
import { CategoryImportProbe } from './application/use-cases/category-import-probe.use-case';
import { CategoryImportDryRun } from './application/use-cases/category-import-dry-run.use-case';
import { CategoryImportApply } from './application/use-cases/category-import-apply.use-case';
import { CategoryTreeExport } from './application/use-cases/category-tree-export.use-case';
import { CategoryImportController } from './presentation/category-import.controller';
import { CategoryRestructureProbe } from './application/use-cases/category-restructure-probe.use-case';
import { CategoryAdminGet } from './application/use-cases/category-admin-get.use-case';
import { CategoryAdminTree } from './application/use-cases/category-admin-tree.use-case';
import { CategoryImpact } from './application/use-cases/category-impact.use-case';
import { CategoryAdminController } from './presentation/category-admin.controller';
import { OwnBrandController } from './presentation/own-brand.controller';
import { PublicCategoryImageController } from './presentation/public-category-image.controller';
import { PublicBrandImageController } from './presentation/public-brand-image.controller';
import { PublicBrandController } from './presentation/public-brand.controller';
import { catalogProviders } from './infrastructure/catalog-providers';
import { assertCatalogConfigured } from './infrastructure/market-config-boot-check';
import { seedAttributesJob } from './presentation/jobs/seed-attributes.job';
import { addStartingNamesJob } from './presentation/jobs/add-starting-names.job';
import { upgradeCoreGroupsJob } from './presentation/jobs/upgrade-core-groups.job';
import { CatalogFacadeImplementation } from './presentation/catalog.facade';
import { SearchIndexStampQuery } from './application/use-cases/search-index-stamp.use-case';
import { CatalogIndexFacadeImplementation } from './presentation/catalog-index.facade';
import { seedCategoryTreeJob } from './presentation/jobs/seed-category-tree.job';

/**
 * The Nest token of each dependency name the use cases of catalog share: a use case's dependency
 * object is built from these by {@link useCaseProvider}, so a name always means the same port.
 */
import {
  DESCRIPTION_WRITER_MODEL,
  DESCRIPTION_WRITER_SWITCHES,
  MARKET_DAY_CALENDAR,
} from './application/ports/description-writer';
import { AdminAiModelSetup } from './application/use-cases/admin-ai-model-setup.use-case';
import { AdminDescriptionDraft } from './application/use-cases/admin-description-draft.use-case';
import { AdminDescriptionWriterStatus } from './application/use-cases/admin-description-writer-status.use-case';
import { OwnDescriptionDraft } from './application/use-cases/own-description-draft.use-case';
import { OwnFoodBarcodeLookup } from './application/use-cases/own-food-barcode-lookup.use-case';
import { OwnFoodBarcodeStatus } from './application/use-cases/own-food-barcode-status.use-case';
import { FOOD_BARCODE_SOURCE, FOOD_BARCODE_SWITCH } from './application/ports/food-barcode';
import { OwnFoodLabelRead } from './application/use-cases/own-food-label-read.use-case';
import { OwnFoodLabelReadStatus } from './application/use-cases/own-food-label-read-status.use-case';
import {
  LABEL_PHOTO_PREPARER,
  LABEL_READ_MODEL,
  LABEL_READ_SWITCH,
} from './application/ports/label-read';
import { FoodBarcodeController } from './presentation/food-barcode.controller';
import { FoodLabelReadController } from './presentation/food-label-read.controller';
import { OwnDescriptionWriterStatus } from './application/use-cases/own-description-writer-status.use-case';
import {
  AdminDescriptionWriterController,
  OwnDescriptionWriterController,
} from './presentation/description-writer.controller';
import { OwnBusinessActivitiesController } from './presentation/own-business-activities.controller';
import { LanguagesModule } from '../languages';
import { SettingsModule } from '../settings';
import { ListsModule, registerLists } from '../lists';
import { CATALOG_LISTS } from './application/saved-filters/list-definitions';
import { VARIANT_ADMIN_READER } from './application/ports/variant-admin.reader';
import { VARIANT_TYPE_SETTINGS_STORE } from './application/ports/variant-type-settings.store';
import { AdminVariantTypeGet } from './application/use-cases/admin-variant-type-get.use-case';
import { AdminVariantTypesList } from './application/use-cases/admin-variant-types-list.use-case';
import { AdminVariantIssueCounts } from './application/use-cases/admin-variant-issue-counts.use-case';
import { AdminVariantsExport } from './application/use-cases/admin-variants-export.use-case';
import { AttributeFilesExport } from './application/use-cases/attribute-files-export.use-case';
import { AttributeImportCheck } from './application/use-cases/attribute-import-check.use-case';
import { AttributeImportRun } from './application/use-cases/attribute-import-run.use-case';
import { AttributeFileController } from './presentation/attribute-file.controller';
import { AdminVariantsList } from './application/use-cases/admin-variants-list.use-case';
import { VariantTypeSettingsEdit } from './application/use-cases/variant-type-settings-edit.use-case';
import { VariantAdminController } from './presentation/variant-admin.controller';

/** The ports of the two category Offer review flag changes (risk-based Offer approval slice 4). */
const CATEGORY_OFFER_REVIEW_FLAG_CHANGE_PORTS = {
  unitOfWork: true,
  categoryFlags: true,
  audit: true,
  stepUp: true,
  clock: true,
  ids: true,
} as const;

const PHOTO_CUTOUT_PORTS = {
  unitOfWork: true,
  photoStudio: true,
  audit: true,
  stepUp: true,
  clock: true,
} as const;

/** This module's own registrar for System requests (never exported from the barrel). */
const CATALOG_SYSTEM_CHANGES = createSystemChangeRegistrar('catalog');

/** The three key probes the category reads use for their allowed actions (categories C1). */
const CATEGORY_ACTION_PROBES = Symbol('CATEGORY_ACTION_PROBES');

/**
 * The row use cases of the seller import hold the interactive use case of the same action, built
 * with a save budget that spends nothing (catalog design 14c): the import is bounded by its own
 * limits instead. These instances are private to the import and never reach a route.
 */
const OWN_IMPORT_PRODUCT_CREATE = Symbol('CATALOG_OWN_IMPORT_PRODUCT_CREATE');
const OWN_IMPORT_OFFER_CREATE = Symbol('CATALOG_OWN_IMPORT_OFFER_CREATE');
const OWN_IMPORT_OFFER_EDIT = Symbol('CATALOG_OWN_IMPORT_OFFER_EDIT');
/** The attribute edit the file import runs: the same use case, with no review (import is not reviewed). */
const ATTRIBUTE_IMPORT_EDIT = Symbol('CATALOG_ATTRIBUTE_IMPORT_EDIT');
/** The attribute create the file import runs: the same use case, with no review. */
const ATTRIBUTE_IMPORT_CREATE = Symbol('CATALOG_ATTRIBUTE_IMPORT_CREATE');
const OWN_IMPORT_IMAGE_UPLOAD = Symbol('CATALOG_OWN_IMPORT_IMAGE_UPLOAD');
/** `platform-product.upload-image` for the admin import's run: no interactive save budget, studio priority 1. */
const PLATFORM_IMPORT_IMAGE_UPLOAD = Symbol('CATALOG_PLATFORM_IMPORT_IMAGE_UPLOAD');
const NO_SAVE_BUDGET = { reserveSaves: (): Promise<null> => Promise.resolve(null) } as const;

const PORT = {
  unitOfWork: UNIT_OF_WORK,
  purgeMark: SELLER_PURGE_MARK,
  aiSuggestions: AI_LISTING_SUGGESTION_REPOSITORY,
  model: DESCRIPTION_WRITER_MODEL,
  switches: DESCRIPTION_WRITER_SWITCHES,
  labelModel: LABEL_READ_MODEL,
  labelSwitch: LABEL_READ_SWITCH,
  labelPhotos: LABEL_PHOTO_PREPARER,
  barcodeSource: FOOD_BARCODE_SOURCE,
  barcodeSwitch: FOOD_BARCODE_SWITCH,
  calendar: MARKET_DAY_CALENDAR,
  categories: PLATFORM_CATEGORY_REPOSITORY,
  seed: CATEGORY_SEED,
  attributes: ATTRIBUTE_REPOSITORY,
  attributeSeed: ATTRIBUTE_SEED,
  startingNames: STARTING_NAMES_SOURCE,
  certificateWords: CERTIFICATE_WORDS,
  nameFlags: STARTING_NAME_FLAGS,
  namesOnceGiven: NAMES_ONCE_GIVEN,
  outbox: OUTBOX_WRITER,
  clock: CLOCK,
  retention: RETENTION_PERIODS,
  ids: ID_GENERATOR,
  products: PRODUCT_REPOSITORY,
  workingCopies: WORKING_COPY_REPOSITORY,
  counters: RATE_COUNTER_REPOSITORY,
  counterKeys: RATE_COUNTER_KEYS,
  counterWindows: RATE_COUNTER_WINDOWS,
  policy: CATALOG_MARKET_POLICY,
  contentLanguages: CONTENT_LANGUAGES,
  marketLocales: MARKET_LOCALES,
  reviewInputs: OFFER_REVIEW_INPUTS,
  referrals: OFFER_REVIEW_REFERRAL_STORE,
  editReview: OfferEditReview,
  probation: SellerReviewProbation,
  standings: SELLER_REVIEW_STANDING_REPOSITORY,
  categoryFlags: CATEGORY_OFFER_REVIEW_FLAGS_STORE,
  sellerFlags: SELLER_OFFER_REVIEW_FLAGS_READER,
  queueFacts: OFFER_REVIEW_QUEUE_FACTS,
  stops: OFFER_REVIEW_STOPS_READER,
  changes: AdminOfferChangesList,
  postReviews: OFFER_POST_REVIEW_REPOSITORY,
  sampler: OFFER_POST_REVIEW_SAMPLER,
  dietReviews: DIET_REVIEW_REPOSITORY,
  foodVerifications: FOOD_VERIFICATION_REPOSITORY,
  dietReports: DIET_REPORT_REPOSITORY,
  dietSources: DIET_REVIEW_SOURCE_READER,
  dietSampler: DIET_REVIEW_SAMPLER,
  dietFactsReader: DIET_FACTS_READER,
  handledAllergens: HANDLED_ALLERGENS_READER,
  foodThresholds: FOOD_THRESHOLDS_READER,
  foodBuyerDisplay: FOOD_BUYER_DISPLAY_READER,
  dietReviewsList: AdminDietReviewsList,
  dietReviewApprove: AdminDietReviewApprove,
  postReviewsList: AdminOfferPostReviewsList,
  postReviewApprove: AdminOfferPostReviewApprove,
  stepUp: STEP_UP_CONSUMER,
  pendingChanges: OFFER_PENDING_CHANGE_REPOSITORY,
  matcher: CLAIM_TEXT_MATCHER,
  check: CheckClaimText,
  save: SaveWorkingCopy,
  saveDraft: SaveDraft,
  productTypes: PRODUCT_TYPE_LOOKUP,
  revisions: PRODUCT_REVISION_REPOSITORY,
  freeze: FreezeRevision,
  submit: SubmitProduct,
  addSizes: AddSizes,
  reader: OFFER_SELL_UNITS_READER,
  onSaleSpansReader: ON_SALE_SPANS_READER,
  searchReader: OFFER_SEARCH_FACTS_READER,
  platformSearchReader: PLATFORM_PRODUCT_SEARCH_READER,
  filterReader: SEARCH_FILTER_READER,
  namesReader: OFFER_NAMES_READER,
  labelsReader: SELL_UNIT_LABELS_READER,
  productSellUnitFacts: PRODUCT_SELL_UNIT_FACTS_READER,
  activeOfferCounts: ACTIVE_OFFER_COUNTS_READER,
  taxCategoriesReader: OFFER_TAX_CATEGORIES_READER,
  shippingSafetyReader: OFFER_SHIPPING_SAFETY_READER,
  primaryCategoriesReader: OFFER_PRIMARY_CATEGORIES_READER,
  commissionOffersReader: COMMISSION_OFFERS_READER,
  pendingRevisionsReader: PENDING_PRODUCT_REVISIONS_READER,
  productOwnersReader: SELLER_PRODUCT_OWNERS_READER,
  sellersWithProductsReader: SELLERS_WITH_PRODUCTS_READER,
  sellerDrafts: SELLER_DRAFTS_READER,
  sellerOfferTexts: SELLER_OFFER_TEXTS,
  productLinkingReader: PRODUCT_LINKING_READER,
  productGroupsReader: PRODUCT_GROUPS_READER,
  productCardsReader: PUBLISHED_PRODUCT_CARDS_READER,
  treeReader: CATEGORY_TREE_READER,
  publicCategories: PUBLIC_CATEGORY_READER,
  foodVocabulary: FOOD_VOCABULARY_READER,
  offers: OFFER_REPOSITORY,
  sellUnits: OFFER_SELL_UNIT_REPOSITORY,
  offerFinder: OWN_OFFER_FINDER,
  claims: ClaimQueryBuilder,
  evaluator: CLAIM_EVALUATOR,
  categoryPaths: CATEGORY_PATHS_READER,
  eligibility: SELLER_ELIGIBILITY_READER,
  drafting: SELLER_DRAFTING_READER,
  eligibilityStatus: SELLER_ELIGIBILITY_STATUS_READER,
  allowedTypes: ALLOWED_PRODUCT_TYPES_READER,
  sellerNames: SELLER_NAMES_READER,
  storeSearch: STORE_NAME_SEARCH,
  ownReader: OWN_CATALOG_READER,
  adminProductsReader: ADMIN_PRODUCTS_READER,
  adminVariantsReader: ADMIN_VARIANTS_READER,
  customVariantLabelsReader: CUSTOM_VARIANT_LABELS_READER,
  candidateMatcher: CLAIM_TERMS_CANDIDATE_MATCHER,
  impactReader: CLAIM_TEXT_IMPACT_READER,
  images: PRODUCT_IMAGE_REPOSITORY,
  imageProcessor: IMAGE_PROCESSOR,
  photoStudio: PHOTO_STUDIO_REPOSITORY,
  photoMarks: PHOTO_MARK_READER,
  sellerPhotoStudio: SELLER_PHOTO_STUDIO_READER,
  studioPriority: STUDIO_PRIORITY,
  studioJobs: PHOTO_STUDIO_JOB_STORE,
  studioRunLimits: PHOTO_STUDIO_RUN_LIMITS,
  cutoutEngine: CUTOUT_ENGINE,
  photoStudioEntitlements: PHOTO_STUDIO_ENTITLEMENTS,
  objectStore: OBJECT_STORE,
  requests: TAG_REEVALUATION_REQUESTS,
  tagSelection: TAG_SELECTION_READER,
  listingsReader: OFFER_LISTINGS_READER,
  publishedProductReader: PUBLISHED_PRODUCT_READER,
  gtinRegistry: VARIANT_GTIN_REGISTRY,
  publishedImagesReader: PUBLISHED_IMAGES_READER,
  ownerContacts: OFFER_OWNER_CONTACT,
  mailTransport: MAIL_TRANSPORT,
  mailTexts: MAIL_TEXTS,
  mailSettings: OFFER_OWNER_MAIL_SETTINGS,
  notices: OFFER_OWNER_NOTICES,
  audit: AUDIT_WRITER,
  // The brand page's History card reads catalog's own audit rows (brands v2 phase 5).
  auditTrail: AUDIT_TRAIL_READER,
  pause: AdminProductPause,
  pauseProbe: ProductPauseProbe,
  deleteProbe: ProductDeleteProbe,
  retireProbe: PlatformProductRetireProbe,
  platformEditProbe: PlatformProductEditProbe,
  attributeEditProbe: AttributeEditProbe,
  attributeRestructureProbe: AttributeRestructureProbe,
  brandEditProbe: BrandEditProbe,
  productApproveProbe: ProductApproveProbe,
  variantApprove: VariantRequestApprove,
  variantDecline: VariantRequestDecline,
  attributeApprove: AttributeSuggestionApprove,
  attributeReject: AttributeSuggestionReject,
  topicApprove: TopicSuggestionApprove,
  topicReject: TopicSuggestionReject,
  proposalApprove: CategoryProposalApprove,
  brandApprove: BrandApprove,
  brandArchive: BrandArchive,
  brandEdit: BrandEdit,
  brandMerge: BrandMerge,
  proposalReject: CategoryProposalReject,
  revisionApprove: ProductRevisionApprove,
  revisionRequestChanges: ProductRevisionRequestChanges,
  offerApprove: OfferApprove,
  offerRequestChanges: OfferRequestChanges,
  activityEditProbe: BusinessActivityEditProbe,
  topicManageProbe: TopicManageProbe,
  ownEditProbe: OwnProductEditProbe,
  resume: AdminProductResume,
  withdraw: AdminProductWithdraw,
  retire: PlatformProductRetire,
  importJobs: PLATFORM_IMPORT_REPOSITORY,
  photoJobs: PLATFORM_IMPORT_PHOTO_REPOSITORY,
  photoStore: IMPORT_PHOTO_STORE,
  imageUpload: PLATFORM_IMPORT_IMAGE_UPLOAD,
  imageList: PlatformProductImageList,
  moveStore: CATEGORY_PRODUCT_MOVE_STORE,
  sellerJobs: SELLER_IMPORT_REPOSITORY,
  importFacts: SELLER_IMPORT_FACTS_READER,
  ownRowCreate: OwnImportRowCreate,
  ownRowSave: OwnImportRowSave,
  ownRowOfferCreate: OwnImportRowOfferCreate,
  ownRowOfferEdit: OwnImportRowOfferEdit,
  ownImageUpload: OWN_IMPORT_IMAGE_UPLOAD,
  ownImageDelete: OwnProductImageDelete,
  importFiles: IMPORT_FILE_STORE,
  importParsers: IMPORT_FILE_PARSERS,
  sheetWriter: SHEET_WRITER,
  reviewQueue: ReviewQueueList,
  authorisation: AUTHORISATION_CHECK,
  jobContexts: JOB_CALL_CONTEXTS,
  platformCreate: PlatformProductCreate,
  rowSave: PlatformImportRowSave,
  rowSubmit: PlatformImportRowSubmit,
  savedFilters: SAVED_FILTER_REPOSITORY,
  shareCheck: SavedFilterShareCheck,
  sellerSavedFilters: SELLER_SAVED_FILTER_REPOSITORY,
  ownShareCheck: OwnSavedFilterShareCheck,
  brands: BRAND_REPOSITORY,
  merges: BRAND_MERGE_STORE,
  contentUses: BRAND_CONTENT_USES,
  brandReader: BRAND_READER,
  adminCategoryReader: ADMIN_CATEGORY_READER,
  categoryHistoryReader: CATEGORY_HISTORY_READER,
  revisionHistory: PRODUCT_REVISION_HISTORY_READER,
  store: CATEGORY_EDIT_STORE,
  categoryImages: CATEGORY_IMAGE_STORE,
  brandImages: BRAND_IMAGE_STORE,
  unlinkedNames: UNLINKED_BRAND_NAMES_STORE,
  brandPicker: BRAND_PICKER,
  brandImageProcessor: BRAND_IMAGE_PROCESSOR,
  ageRules: CATEGORY_AGE_RULE_STORE,
  presets: CATEGORY_ALLERGEN_PRESET_STORE,
  taxRules: CATEGORY_TAX_RULE_STORE,
  taxAcceptances: PRODUCT_TAX_ACCEPTANCE_STORE,
  taxCorrections: PRODUCT_TAX_CORRECTION_STORE,
  taxProbe: CategoryTaxManageProbe,
  secondAdmin: TAX_SECOND_ADMIN,
  links: PRODUCT_LINKS_STORE,
  ageRuleRegions: AGE_RULE_REGIONS,
  restructure: CATEGORY_RESTRUCTURE_STORE,
  retirement: CATEGORY_RETIREMENT_CHECK,
  categoryProbes: CATEGORY_ACTION_PROBES,
  attributeAdminReader: ATTRIBUTE_ADMIN_READER,
  actors: CHANGE_ACTOR_SOURCE,
  impact: ATTRIBUTE_IMPACT_READER,
  detailsGapReader: PRODUCT_DETAILS_GAP_READER,
  emailStore: MISSING_DETAILS_EMAIL_STORE,
  missingDetailsMailSettings: MISSING_DETAILS_MAIL_SETTINGS,
  familyResolver: ProductFamilyResolver,
  attributeStore: ATTRIBUTE_DEFINITION_STORE,
  attributeCreate: ATTRIBUTE_IMPORT_CREATE,
  attributeEdit: ATTRIBUTE_IMPORT_EDIT,
  review: SYSTEM_REQUEST_RECORDER,
  proposer: SYSTEM_ACTION_PROPOSER,
  openReviews: OPEN_CHANGE_REVIEWS,
  featureSetStore: FEATURE_SET_STORE,
  linkStore: CATEGORY_ATTRIBUTE_LINK_STORE,
  relaxations: ATTRIBUTE_RELAXATION_STORE,
  suggestions: ATTRIBUTE_VALUE_SUGGESTION_STORE,
  variantRequests: VARIANT_REQUEST_STORE,
  topicSuggestions: TOPIC_SUGGESTION_STORE,
  claimLocales: CLAIM_TERM_LOCALES,
  cultureMembers: CULTURE_MEMBERS,
  memberCultures: SELLER_MEMBER_CULTURES,
  certificateTypes: SELLER_CERTIFICATE_TYPES,
  brandAssigner: BRAND_ASSIGNER,
  activities: BUSINESS_ACTIVITY_REPOSITORY,
  categoryExceptions: SELLER_CATEGORY_EXCEPTION_REPOSITORY,
  activityReader: BUSINESS_ACTIVITY_READER,
  cultures: CULTURE_REPOSITORY,
  cultureReader: CULTURE_READER,
  cultureSeed: CULTURE_SEED,
  topics: TOPIC_REPOSITORY,
  topicReader: TOPIC_READER,
  contentFilter: ContentFilter,
  variantAdminReader: VARIANT_ADMIN_READER,
  variantTypeSettings: VARIANT_TYPE_SETTINGS_STORE,
  shelves: SELLER_CATEGORY_STORE,
  capability: CATEGORY_PROPOSAL_CAPABILITY,
  proposalPolicy: CATEGORY_PROPOSAL_POLICY,
  sellerActivities: SELLER_ACTIVITY_READER,
  reviewActivities: SELLER_REVIEW_ACTIVITIES_READER,
  offerChecklist: OFFER_REVIEW_CHECKLIST_STORE,
  sellerCategories: SellerCategoryScope,
} as const satisfies Record<string, InjectionToken>;

type PortName = keyof typeof PORT;

/**
 * The provider of one use case: the gate and the named ports, in a dependency object. `ports`
 * names every key of the use case's own dependency type, each a key of {@link PORT}, and no
 * other: the type checker refuses a missing, unknown or misnamed dependency.
 */
function useCaseProvider<D, U>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: { readonly [K in keyof D]-?: K extends PortName ? true : never },
): FactoryProvider<U> {
  const names = Object.keys(ports) as PortName[];
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...names.map((name) => PORT[name])],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(names.map((name, index) => [name, values[index]])) as D),
  };
}

/**
 * A provider of a use case instance under a token of its own, built from the same named ports as the
 * use case's usual provider but with the dependencies the factory changes (the seller import's row
 * use cases, which hold the interactive use case with no save budget).
 */
function portVariantProvider<D, U>(
  provide: symbol,
  type: new (gate: UseCaseGate, deps: D, ...rest: never[]) => U,
  ports: { readonly [K in keyof D]-?: K extends PortName ? true : never },
  override: Partial<D>,
  extra: readonly unknown[] = [],
): FactoryProvider<U> {
  const names = Object.keys(ports) as PortName[];
  return {
    provide,
    inject: [USE_CASE_GATE, ...names.map((name) => PORT[name])],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => {
      const deps = {
        ...Object.fromEntries(names.map((name, index) => [name, values[index]])),
        ...override,
      } as D;
      return new (type as new (...args: unknown[]) => U)(gate, deps, ...extra);
    },
  };
}

/** The provider of an internal service (no gate, no access declaration): its named ports. */
function serviceProvider<D, U>(
  type: new (deps: D) => U,
  ports: { readonly [K in keyof D]-?: K extends PortName ? true : never },
): FactoryProvider<U> {
  const names = Object.keys(ports) as PortName[];
  return {
    provide: type,
    inject: names.map((name) => PORT[name]),
    useFactory: (...values: unknown[]) =>
      new type(Object.fromEntries(names.map((name, index) => [name, values[index]])) as D),
  };
}

/**
 * Declares the point `catalog.product-type` and registers the two structural types core owns
 * (catalog design 3.1 rows 1 and 3). A Vertical's own type registers through the same call
 * from its `verticals/<vertical>/` folder. The registry is sealed when the application has
 * bootstrapped.
 */
const productTypeProvider: FactoryProvider<string> = {
  provide: Symbol('catalog.product-types'),
  inject: [ExtensionPointRegistry],
  useFactory: (registry: ExtensionPointRegistry): string => {
    registry.declarePoint<ProductTypeHandler>(PRODUCT_TYPE_POINT, 'catalog', isProductTypeHandler);
    for (const handler of [simpleProductType, configurableProductType]) {
      registry.register(PRODUCT_TYPE_POINT, handler.typeCode, handler, { module: 'catalog' });
    }
    return 'catalog';
  },
};

/**
 * The catalog bounded context (docs/design/domain/catalog.md; ADR-0013), filled slice by slice.
 * Slice 1 binds its outbox writer and events, the product store and the two structural product
 * types; slice 2 adds the category store and the seed job; its other use cases arrive with
 * slices 6 and 7.
 */
const RESTRUCTURE_DEPS = {
  review: true,
  proposer: true,
  unitOfWork: true,
  store: true,
  restructure: true,
  categories: true,
  policy: true,
  retirement: true,
  taxRules: true,
  offers: true,
  requests: true,
  audit: true,
  outbox: true,
  clock: true,
  ids: true,
} as const;

/** The ports of the category tax rule (tax section PR 1.3). */
const CATEGORY_TAX_DRAFT_PORTS = {
  unitOfWork: true,
  store: true,
  categories: true,
  taxRules: true,
  policy: true,
  clock: true,
  ids: true,
  secondAdmin: true,
} as const;

const ATTRIBUTE_CREATE_PORTS = {
  unitOfWork: true,
  attributeStore: true,
  policy: true,
  matcher: true,
  claimLocales: true,
  audit: true,
  clock: true,
  ids: true,
  review: true,
} as const;

const ATTRIBUTE_EDIT_PORTS = {
  unitOfWork: true,
  attributeStore: true,
  relaxations: true,
  policy: true,
  matcher: true,
  claimLocales: true,
  audit: true,
  clock: true,
  ids: true,
  review: true,
} as const;

/** The ports of the attribute revision history reads (revision history design, phase 1). */
const ATTRIBUTE_HISTORY_PORTS = {
  unitOfWork: true,
  attributeAdminReader: true,
  actors: true,
} as const;

const PRODUCT_REVISION_HISTORY_PORTS = {
  unitOfWork: true,
  products: true,
  revisionHistory: true,
  actors: true,
} as const;

const CATEGORY_HISTORY_PORTS = {
  unitOfWork: true,
  categoryHistoryReader: true,
  actors: true,
  policy: true,
} as const;

/** The ports the reverters of area catalogue (Admin Inbox › System requests) are built from. */
const REVERT_PORTS = [
  ['store', CATEGORY_EDIT_STORE],
  ['categories', PLATFORM_CATEGORY_REPOSITORY],
  ['linkStore', CATEGORY_ATTRIBUTE_LINK_STORE],
  ['attributeAdminReader', ATTRIBUTE_ADMIN_READER],
  ['attributeStore', ATTRIBUTE_DEFINITION_STORE],
  ['relaxations', ATTRIBUTE_RELAXATION_STORE],
  ['unitOfWork', UNIT_OF_WORK],
  ['policy', CATALOG_MARKET_POLICY],
  ['matcher', CLAIM_TEXT_MATCHER],
  ['claimLocales', CLAIM_TERM_LOCALES],
  ['contentFilter', ContentFilter],
  ['authorisation', AUTHORISATION_CHECK],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
] as const satisfies readonly (readonly [keyof CatalogueRevertDependencies, InjectionToken])[];

/** The reverters of area catalogue, registered with System requests below. */
const REVERTERS = [
  [CATEGORY_DETAILS_SUBJECT_KIND, CategoryDetailsReverter],
  [ATTRIBUTE_DEFINITION_SUBJECT_KIND, AttributeDefinitionReverter],
  [CATEGORY_LINKS_SUBJECT_KIND, CategoryLinksReverter],
] as const;

/** The ports the structure reverters and the appliers of area catalogue are built from. */
const STRUCTURE_PORTS = [
  'unitOfWork',
  'store',
  'restructure',
  'categories',
  'policy',
  'retirement',
  'taxRules',
  'offers',
  'requests',
  'audit',
  'outbox',
  'clock',
  'ids',
  'attributeStore',
  'relaxations',
  'impact',
  'featureSetStore',
  'attributeAdminReader',
  'matcher',
  'claimLocales',
  'moveStore',
  'adminCategoryReader',
  'authorisation',
] as const satisfies readonly (keyof CatalogueStructureDependencies & PortName)[];

type StructureBuild = (deps: CatalogueStructureDependencies) => object;

function structureProvider(token: symbol, build: StructureBuild): FactoryProvider<object> {
  return {
    provide: token,
    inject: STRUCTURE_PORTS.map((name) => PORT[name]),
    useFactory: (...values: unknown[]) =>
      build(
        Object.fromEntries(
          STRUCTURE_PORTS.map((name, index) => [name, values[index]]),
        ) as unknown as CatalogueStructureDependencies,
      ),
  };
}

/** Creates and moves of area catalogue: live at once, undone on a reject (review mode). */
const STRUCTURE_REVERTERS: readonly (readonly [string, StructureBuild])[] = [
  [CATEGORY_CREATE_SUBJECT_KIND, (deps) => new CategoryCreateReverter(deps)],
  [CATEGORY_MOVE_SUBJECT_KIND, (deps) => new CategoryMoveReverter(deps)],
  [CATEGORY_REORDER_SUBJECT_KIND, (deps) => new CategoryReorderReverter(deps)],
  [ATTRIBUTE_CREATE_SUBJECT_KIND, (deps) => new AttributeCreateReverter(deps)],
];

/**
 * Every key the action's own route declares (its use case's `allOf`), so the approver needs what
 * the author needed (Hassan L2): derived from the declaration, it cannot drift from it.
 */
function routeKeys(access: AccessDeclaration): readonly string[] {
  if (access.rule.kind !== 'permissions' || access.rule.allOf.length === 0) {
    throw new Error(`catalog: ${access.name} declares no permission keys`);
  }
  return access.rule.allOf;
}

/**
 * Discards, merges, archives, a move of products and a new feature set of area catalogue: they
 * wait for a second admin's approval (approval mode), each kind with every key its route needs.
 */
const APPLIERS: readonly (readonly [string, readonly string[], StructureBuild])[] = [
  [
    CATEGORY_DISCARD_SUBJECT_KIND,
    routeKeys(CategoryDiscard.access),
    (deps) => new CategoryActionApplier(deps, ['discard']),
  ],
  [
    CATEGORY_RESTRUCTURE_SUBJECT_KIND,
    // Merge and archive declare the same key; both are checked.
    [...new Set([...routeKeys(CategoryMerge.access), ...routeKeys(CategoryArchive.access)])],
    (deps) => new CategoryActionApplier(deps, ['merge', 'archive']),
  ],
  [
    CATEGORY_PRODUCTS_MOVE_SUBJECT_KIND,
    routeKeys(CategoryMoveProducts.access),
    (deps) => new ProductsMoveApplier(deps),
  ],
  [
    ATTRIBUTE_DISCARD_SUBJECT_KIND,
    routeKeys(AttributeDefinitionDiscard.access),
    (deps) => new AttributeActionApplier(deps, ['discard']),
  ],
  [
    ATTRIBUTE_RESTRUCTURE_SUBJECT_KIND,
    [
      ...new Set([
        ...routeKeys(AttributeArchive.access),
        ...routeKeys(AttributeMerge.access),
        ...routeKeys(AttributeValuesMerge.access),
      ]),
    ],
    (deps) => new AttributeActionApplier(deps, ['archive', 'merge', 'merge-values']),
  ],
  [
    FEATURE_SET_CREATE_SUBJECT_KIND,
    routeKeys(FeatureSetCreate.access),
    (deps) => new FeatureSetCreateApplier(deps),
  ],
];

/** The keys each approval kind is registered with (read by the wiring spec). */
export const CATALOGUE_APPLIER_PERMISSIONS: ReadonlyMap<string, readonly string[]> = new Map(
  APPLIERS.map(([kind, permission]) => [kind, permission]),
);

@Module({
  controllers: [
    PlatformProductController,
    OwnOfferController,
    OwnProductController,
    OwnTopicController,
    ProductImageController,
    OfferReviewController,
    OfferPostReviewController,
    DietReviewController,
    OwnFoodVerificationController,
    PlatformFoodVerificationController,
    CatalogOfferReviewController,
    PhotoCutoutController,
    PhotoStudioSettingsController,
    PublicPhotoTileController,
    PhotoStudioReprocessController,
    PhotoMarkCheckController,
    OwnPhotoStudioController,
    AdminSellerPhotoStudioController,
    OwnReviewStandingController,
    AdminProductListController,
    AdminCustomVariantLabelsController,
    ClaimTermsImpactCountController,
    VariantAdminController,
    AttributeFileController,
    AdminProductBulkController,
    PlatformImportController,
    SellerImportController,
    SavedFilterController,
    SellerSavedFilterController,
    ProductReviewController,
    ProductImageReviewController,
    PlatformProductImageController,
    PublicCategoryController,
    PublicProductImageController,
    BrandAdminController,
    UnlinkedBrandNamesController,
    OwnBrandPickerController,
    AdminBrandPickerController,
    AttributeAdminController,
    AttributeRelaxationController,
    AttributeRestructureController,
    AttributeSuggestionController,
    OwnAttributeSuggestionController,
    OwnAttributeSuggestionsController,
    OwnVariantRequestController,
    OwnVariantRequestsController,
    VariantRequestController,
    TopicSuggestionController,
    QueueBulkController,
    OwnTopicSuggestController,
    OwnTopicSuggestionsController,
    CategoryAdminController,
    CategoryImportController,
    BusinessActivityAdminController,
    SellerCategoryExceptionAdminController,
    CultureAdminController,
    TopicAdminController,
    OwnBrandController,
    PublicBrandController,
    PublicFoodVocabularyController,
    PublicFoodFactsController,
    DietReportController,
    PublicBrandImageController,
    PublicCategoryImageController,
    OwnCategoryProposalController,
    CategoryProposalAdminController,
    OwnDescriptionWriterController,
    FoodLabelReadController,
    FoodCategoryPresetsController,
    AdminCategoryAllergenPresetController,
    AdminCategoryTaxReadinessController,
    AdminCategoryTaxRuleController,
    AdminProductLinksController,
    AdminProductTaxDifferenceController,
    AdminProductTaxCorrectionController,
    FoodBarcodeController,
    AdminDescriptionWriterController,
    OwnBusinessActivitiesController,
  ],
  imports: [
    CertificationModule,
    SellersModule,
    MembershipsModule,
    CatalogReferencesModule,
    IdentityModule,
    LanguagesModule,
    SettingsModule,
    ListsModule,
  ],
  providers: [
    ...[
      CountClaimsWithoutCertificate,
      CountPendingOffers,
      CountPendingRevisions,
      CountBrandMerges,
      CountCategoryProposals,
      ReadOfferReviewQueue,
      CountPhotosNeedAttention,
      CountOfferChanges,
      CountOfferPostReviews,
      CountDietReviews,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CATALOG_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CatalogWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: CATALOG_WORK_QUEUE_FACADE,
      inject: [
        CountClaimsWithoutCertificate,
        CountPendingOffers,
        CountPendingRevisions,
        CountBrandMerges,
        CountCategoryProposals,
        ReadOfferReviewQueue,
        CountPhotosNeedAttention,
        CountOfferChanges,
        CountOfferPostReviews,
        CountDietReviews,
      ],
      useFactory: (
        claimsWithoutCertificate: CountClaimsWithoutCertificate,
        pendingOffers: CountPendingOffers,
        pendingRevisions: CountPendingRevisions,
        brandMerges: CountBrandMerges,
        categoryProposals: CountCategoryProposals,
        offerReviewQueue: ReadOfferReviewQueue,
        photosNeedAttention: CountPhotosNeedAttention,
        offerChanges: CountOfferChanges,
        offerPostReviews: CountOfferPostReviews,
        dietReviews: CountDietReviews,
      ) =>
        new CatalogWorkQueueFacadeImplementation(
          claimsWithoutCertificate,
          pendingOffers,
          pendingRevisions,
          brandMerges,
          categoryProposals,
          offerReviewQueue,
          photosNeedAttention,
          offerChanges,
          offerPostReviews,
          dietReviews,
        ),
    },
    PersistenceModule.outboxWriterFor('catalog'),
    PersistenceModule.auditWriterFor('catalog'),
    PersistenceModule.auditTrailReaderFor('catalog'),
    registerAuditActions('catalog', CATALOG_AUDIT_ACTIONS),
    registerLists('catalog', CATALOG_LISTS),
    registerEvents('catalog', CATALOG_EVENTS),
    productTypeProvider,
    {
      provide: 'CATALOG_MARKET_CONFIG_CHECK',
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => {
        assertCatalogConfigured(markets);
        return true;
      },
    },
    // Pushes its catalogue into the permission registry (identity slice 8a-1, PF 6.1).
    registerPermissions('catalog', CATALOG_PERMISSIONS),
    registerCapabilities('catalog', CATALOG_AI_CAPABILITIES),
    // The writer's synthetic evaluation set for evaluation runs and the playground (G4c).
    registerEvaluationSuites('catalog', CATALOG_AI_EVALUATION_SUITES),
    registerStepUpActions('catalog', CATALOG_STEP_UP_ACTIONS),
    ...catalogProviders,
    serviceProvider(CheckClaimText, {
      unitOfWork: true,
      matcher: true,
      counters: true,
      counterKeys: true,
      policy: true,
      clock: true,
    }),
    serviceProvider(SaveWorkingCopy, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      counters: true,
      counterKeys: true,
      policy: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    serviceProvider(SaveDraft, {
      unitOfWork: true,
      check: true,
      save: true,
      workingCopies: true,
      policy: true,
      gtinRegistry: true,
      contentFilter: true,
    }),
    {
      provide: PRODUCT_TYPE_LOOKUP,
      inject: [ExtensionPointRegistry],
      useFactory:
        (registry: ExtensionPointRegistry): ProductTypeLookup =>
        (typeCode) =>
          registry.get<ProductTypeHandler>(PRODUCT_TYPE_POINT, typeCode),
    },
    {
      provide: FreezeRevision,
      inject: [
        ATTRIBUTE_REPOSITORY,
        CATALOG_MARKET_POLICY,
        PRODUCT_TYPE_LOOKUP,
        PRODUCT_IMAGE_REPOSITORY,
        ATTRIBUTE_VALUE_SUGGESTION_STORE,
        PRODUCT_REVISION_REPOSITORY,
        ProductFamilyResolver,
        TOPIC_READER,
        CATEGORY_TREE_READER,
        CATEGORY_TAX_RULE_STORE,
      ],
      useFactory: (
        attributes: AttributeRepository,
        policy: CatalogMarketPolicy,
        handlerFor: ProductTypeLookup,
        images: ProductImageRepository,
        suggestions: AttributeValueSuggestionStore,
        revisions: ProductRevisionRepository,
        familyResolver: ProductFamilyResolver,
        topics: TopicReader,
        categories: CategoryTreeReader,
        taxRules: CategoryTaxRuleStore,
      ): FreezeRevision =>
        new FreezeRevision({
          attributes,
          familyResolver,
          policy,
          handlerFor,
          images,
          suggestions,
          revisions,
          topics,
          categories,
          taxRules,
        }),
    },
    serviceProvider(ProductFamilyResolver, {
      treeReader: true,
      linkStore: true,
      attributeAdminReader: true,
      policy: true,
    }),
    serviceProvider(ClaimQueryBuilder, { products: true, revisions: true, categoryPaths: true }),
    // A seller's category scope (owner decision 2026-10-31): the picker, the submit and the proposal.
    serviceProvider(SellerCategoryScope, {
      unitOfWork: true,
      sellerActivities: true,
      activities: true,
      treeReader: true,
      categoryExceptions: true,
      clock: true,
    }),
    serviceProvider(SubmitProduct, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      revisions: true,
      freeze: true,
      check: true,
      policy: true,
      outbox: true,
      clock: true,
      ids: true,
      offers: true,
      requests: true,
      audit: true,
      brandAssigner: true,
      sellerCategories: true,
      aiSuggestions: true,
      photoStudio: true,
    }),
    useCaseProvider(OwnDescriptionWriterStatus, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      matcher: true,
      model: true,
      switches: true,
      calendar: true,
      products: true,
      aiSuggestions: true,
      ids: true,
    }),
    useCaseProvider(OwnDescriptionDraft, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      matcher: true,
      model: true,
      switches: true,
      calendar: true,
      products: true,
      aiSuggestions: true,
      ids: true,
    }),
    useCaseProvider(CategoryAllergenPresetRead, {
      unitOfWork: true,
      presets: true,
      dietFactsReader: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryAllergenPresetSet, {
      unitOfWork: true,
      presets: true,
      dietFactsReader: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryTaxRuleRead, {
      unitOfWork: true,
      store: true,
      taxRules: true,
      policy: true,
      adminCategoryReader: true,
    }),
    useCaseProvider(CategoryTaxRuleDraft, CATEGORY_TAX_DRAFT_PORTS),
    useCaseProvider(CategoryTaxRuleSet, {
      unitOfWork: true,
      store: true,
      categories: true,
      taxRules: true,
      policy: true,
      clock: true,
      secondAdmin: true,
      stepUp: true,
      audit: true,
    }),
    useCaseProvider(CategoryTaxReadiness, {
      unitOfWork: true,
      store: true,
      taxRules: true,
      policy: true,
    }),
    useCaseProvider(ProductTaxReadiness, {
      unitOfWork: true,
      adminProductsReader: true,
      policy: true,
    }),
    useCaseProvider(ProductTaxCorrectionDraft, {
      unitOfWork: true,
      taxCorrections: true,
      treeReader: true,
      taxRules: true,
      policy: true,
      secondAdmin: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ProductTaxCorrectionConfirm, {
      unitOfWork: true,
      taxCorrections: true,
      secondAdmin: true,
      stepUp: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductTaxCorrectionOptions, { policy: true }),
    useCaseProvider(ProductTaxCorrectionRead, { unitOfWork: true, taxCorrections: true }),
    useCaseProvider(ProductTaxCorrectionsRun, {
      unitOfWork: true,
      taxCorrections: true,
      products: true,
      revisions: true,
      taxAcceptances: true,
      workingCopies: true,
      treeReader: true,
      taxRules: true,
      policy: true,
      offers: true,
      requests: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
      ownerContacts: true,
      mailSettings: true,
      mailTransport: true,
      mailTexts: true,
    }),
    useCaseProvider(ProductTaxDifferenceAccept, {
      unitOfWork: true,
      treeReader: true,
      taxRules: true,
      taxAcceptances: true,
      policy: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ProductTaxDifferenceReopen, {
      unitOfWork: true,
      taxAcceptances: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryTaxRuleHistory, { unitOfWork: true, taxRules: true, actors: true }),
    useCaseProvider(ProductLinksRead, {
      unitOfWork: true,
      links: true,
      policy: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductLinksSet, {
      unitOfWork: true,
      links: true,
      policy: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(PickedProductsQuery, { unitOfWork: true, links: true }),
    useCaseProvider(PickedProductsSystemQuery, { unitOfWork: true, links: true }),
    useCaseProvider(OwnCategoryAllergenPresets, {
      unitOfWork: true,
      presets: true,
      dietFactsReader: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnFoodLabelReadStatus, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      calendar: true,
      labelModel: true,
      labelSwitch: true,
      labelPhotos: true,
      foodVocabulary: true,
    }),
    useCaseProvider(OwnFoodLabelRead, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      calendar: true,
      labelModel: true,
      labelSwitch: true,
      labelPhotos: true,
      foodVocabulary: true,
    }),
    useCaseProvider(OwnFoodBarcodeStatus, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      calendar: true,
      barcodeSource: true,
      barcodeSwitch: true,
      foodVocabulary: true,
    }),
    useCaseProvider(OwnFoodBarcodeLookup, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      calendar: true,
      barcodeSource: true,
      barcodeSwitch: true,
      foodVocabulary: true,
    }),
    useCaseProvider(AdminDescriptionWriterStatus, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      matcher: true,
      model: true,
      switches: true,
      calendar: true,
      products: true,
      aiSuggestions: true,
      ids: true,
    }),
    useCaseProvider(AdminDescriptionDraft, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      matcher: true,
      model: true,
      switches: true,
      calendar: true,
      products: true,
      aiSuggestions: true,
      ids: true,
    }),
    useCaseProvider(AdminAiModelSetup, {
      unitOfWork: true,
      counters: true,
      counterKeys: true,
      clock: true,
      matcher: true,
      model: true,
      switches: true,
      calendar: true,
      products: true,
      aiSuggestions: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityList, {
      treeReader: true,
      sellerActivities: true,
      unitOfWork: true,
      activityReader: true,
      policy: true,
      activityEditProbe: true,
    }),
    // The activity ids that are active, for sellers' assignment check (ADR-0040 decision 4).
    useCaseProvider(OwnBusinessActivities, {
      unitOfWork: true,
      activityReader: true,
      policy: true,
      treeReader: true,
    }),
    useCaseProvider(BusinessActivitiesActiveQuery, { unitOfWork: true, activityReader: true }),
    useCaseProvider(BusinessActivityLabelsQuery, {
      unitOfWork: true,
      activityReader: true,
      policy: true,
    }),
    useCaseProvider(BusinessActivityReviewChecklistsQuery, {
      unitOfWork: true,
      activityReader: true,
      policy: true,
    }),
    {
      provide: CATALOG_ACTIVITIES_FACADE,
      inject: [
        BusinessActivitiesActiveQuery,
        BusinessActivityLabelsQuery,
        BusinessActivityReviewChecklistsQuery,
      ],
      useFactory: (
        active: BusinessActivitiesActiveQuery,
        labels: BusinessActivityLabelsQuery,
        checklists: BusinessActivityReviewChecklistsQuery,
      ) => new CatalogActivitiesFacadeImplementation(active, labels, checklists),
    },
    // Seller map PR 3: active Offers per seller, for the admin reports.
    useCaseProvider(ActiveOfferCountsQuery, { unitOfWork: true, activeOfferCounts: true }),
    {
      provide: CATALOG_SELLER_OFFERS_FACADE,
      inject: [ActiveOfferCountsQuery],
      useFactory: (counts: ActiveOfferCountsQuery) =>
        new CatalogSellerOffersFacadeImplementation(counts),
    },
    useCaseProvider(BusinessActivityGet, { unitOfWork: true, activities: true }),
    useCaseProvider(BusinessActivityImpact, {
      unitOfWork: true,
      activities: true,
      treeReader: true,
      activityReader: true,
      sellerActivities: true,
    }),
    useCaseProvider(BusinessActivityReach, {
      unitOfWork: true,
      activities: true,
      activityReader: true,
      treeReader: true,
      policy: true,
      sellerActivities: true,
    }),
    useCaseProvider(BusinessActivityCategoryTree, {
      unitOfWork: true,
      activityReader: true,
      treeReader: true,
      policy: true,
    }),
    // Business activities v2 phase 4: per-seller category exceptions (FE-167).
    useCaseProvider(SellerCategoryExceptionList, {
      unitOfWork: true,
      categoryExceptions: true,
      treeReader: true,
      policy: true,
      actors: true,
      clock: true,
    }),
    useCaseProvider(SellerCategoryExceptionAdd, {
      unitOfWork: true,
      categoryExceptions: true,
      treeReader: true,
      policy: true,
      sellerNames: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SellerCategoryExceptionRemove, {
      unitOfWork: true,
      categoryExceptions: true,
      audit: true,
    }),
    useCaseProvider(BusinessActivityRevisionList, {
      unitOfWork: true,
      activities: true,
      activityReader: true,
      treeReader: true,
      policy: true,
      actors: true,
    }),
    useCaseProvider(BusinessActivityDeactivate, {
      unitOfWork: true,
      activities: true,
      activityReader: true,
      sellerActivities: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityActivate, {
      unitOfWork: true,
      activities: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityDelete, {
      unitOfWork: true,
      activities: true,
      sellerActivities: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityBulk, {
      unitOfWork: true,
      activities: true,
      activityReader: true,
      sellerActivities: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityCreate, {
      contentFilter: true,
      unitOfWork: true,
      activities: true,
      treeReader: true,
      policy: true,
      matcher: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BusinessActivityEdit, {
      contentFilter: true,
      unitOfWork: true,
      activities: true,
      treeReader: true,
      policy: true,
      matcher: true,
      clock: true,
      ids: true,
      sellerActivities: true,
    }),
    useCaseProvider(TopicList, {
      unitOfWork: true,
      topicReader: true,
      policy: true,
      topicManageProbe: true,
    }),
    useCaseProvider(OwnTopicList, { unitOfWork: true, topicReader: true, policy: true }),
    useCaseProvider(TopicGet, { unitOfWork: true, topics: true }),
    useCaseProvider(TopicCreate, {
      unitOfWork: true,
      topics: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(TopicEdit, {
      unitOfWork: true,
      topics: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      clock: true,
      outbox: true,
    }),
    useCaseProvider(CultureList, { unitOfWork: true, cultureReader: true }),
    useCaseProvider(CultureGet, { unitOfWork: true, cultures: true }),
    // The culture read for sellers' membership (ADR-0047 decision 3).
    useCaseProvider(CulturesByIdsQuery, { unitOfWork: true, cultureReader: true }),
    useCaseProvider(CulturesByIdsSystemQuery, { unitOfWork: true, cultureReader: true }),
    useCaseProvider(ActiveCulturesQuery, { unitOfWork: true, cultureReader: true }),
    useCaseProvider(ActiveCulturesSystemQuery, { unitOfWork: true, cultureReader: true }),
    // The culture filter (multi-culture package 3a; ADR-0047 decisions 5 and 6).
    useCaseProvider(OfferCultureVisibility, {
      unitOfWork: true,
      offers: true,
      claims: true,
      evaluator: true,
      cultureReader: true,
      cultures: true,
      memberCultures: true,
      certificateTypes: true,
    }),
    useCaseProvider(OfferCultureVisibilitySystem, {
      unitOfWork: true,
      offers: true,
      claims: true,
      evaluator: true,
      cultureReader: true,
      cultures: true,
      memberCultures: true,
      certificateTypes: true,
    }),
    {
      provide: CATALOG_CULTURES_FACADE,
      inject: [
        CulturesByIdsQuery,
        CulturesByIdsSystemQuery,
        ActiveCulturesQuery,
        ActiveCulturesSystemQuery,
        OfferCultureVisibility,
        OfferCultureVisibilitySystem,
      ],
      useFactory: (
        byIds: CulturesByIdsQuery,
        byIdsSystem: CulturesByIdsSystemQuery,
        active: ActiveCulturesQuery,
        activeSystem: ActiveCulturesSystemQuery,
        visibility: OfferCultureVisibility,
        visibilitySystem: OfferCultureVisibilitySystem,
      ) =>
        new CatalogCulturesFacadeImplementation({
          byIds,
          byIdsSystem,
          active,
          activeSystem,
          visibility,
          visibilitySystem,
        }),
    },
    useCaseProvider(CultureCreate, {
      unitOfWork: true,
      cultures: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      evaluator: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CultureEdit, {
      unitOfWork: true,
      cultures: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      cultureMembers: true,
      evaluator: true,
      audit: true,
      clock: true,
      outbox: true,
      ids: true,
    }),
    useCaseProvider(CultureCategoryMarks, {
      unitOfWork: true,
      cultures: true,
      treeReader: true,
      policy: true,
    }),
    useCaseProvider(CultureCategoryMarkSet, {
      unitOfWork: true,
      cultures: true,
      treeReader: true,
      policy: true,
      audit: true,
      clock: true,
      outbox: true,
      ids: true,
    }),
    useCaseProvider(CultureCategoryMarkClear, {
      unitOfWork: true,
      cultures: true,
      audit: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(SeedCultures, {
      unitOfWork: true,
      cultures: true,
      cultureSeed: true,
      policy: true,
      evaluator: true,
      matcher: true,
      claimLocales: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BrandList, {
      policy: true,
      unitOfWork: true,
      brandReader: true,
      brandEditProbe: true,
      sellerNames: true,
    }),
    useCaseProvider(BrandExport, {
      policy: true,
      unitOfWork: true,
      brandReader: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(AttributeAdminList, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      attributeEditProbe: true,
      attributeRestructureProbe: true,
      review: true,
    }),
    useCaseProvider(AttributeAdminGet, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      review: true,
    }),
    useCaseProvider(AttributeRevisionList, ATTRIBUTE_HISTORY_PORTS),
    useCaseProvider(AttributeRevisionChanges, ATTRIBUTE_HISTORY_PORTS),
    useCaseProvider(AttributeChangeList, ATTRIBUTE_HISTORY_PORTS),
    useCaseProvider(AttributeChangeExport, {
      ...ATTRIBUTE_HISTORY_PORTS,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(CategoryRevisionList, CATEGORY_HISTORY_PORTS),
    useCaseProvider(CategoryChangeList, CATEGORY_HISTORY_PORTS),
    useCaseProvider(CategoryChangeExport, {
      ...CATEGORY_HISTORY_PORTS,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(FeatureSetAdminList, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      review: true,
    }),
    useCaseProvider(AttributeDefinitionCreate, ATTRIBUTE_CREATE_PORTS),
    portVariantProvider(
      ATTRIBUTE_IMPORT_CREATE,
      AttributeDefinitionCreate,
      ATTRIBUTE_CREATE_PORTS,
      { review: NO_REVIEW },
      [],
    ),
    useCaseProvider(AttributeDefinitionEdit, ATTRIBUTE_EDIT_PORTS),
    portVariantProvider(
      ATTRIBUTE_IMPORT_EDIT,
      AttributeDefinitionEdit,
      ATTRIBUTE_EDIT_PORTS,
      { review: NO_REVIEW },
      [],
    ),
    useCaseProvider(AttributeRelaxationRequestCreate, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeRelaxationConfirm, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeRelaxationCancel, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeImpactGet, {
      unitOfWork: true,
      attributeStore: true,
      impact: true,
    }),
    useCaseProvider(AttributeValuesMerge, {
      review: true,
      proposer: true,
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeConvert, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeMerge, {
      review: true,
      proposer: true,
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      impact: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeArchive, {
      review: true,
      proposer: true,
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      impact: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeArchiveRequestCreate, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      impact: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeArchiveConfirm, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      impact: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AttributeArchiveRequestListOpen, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      clock: true,
    }),
    useCaseProvider(AttributeRelaxationListOpen, {
      unitOfWork: true,
      attributeStore: true,
      relaxations: true,
      clock: true,
    }),
    useCaseProvider(OwnAttributeValueSuggest, {
      unitOfWork: true,
      products: true,
      attributes: true,
      attributeStore: true,
      suggestions: true,
      workingCopies: true,
      familyResolver: true,
      eligibility: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnAttributeSuggestionsList, {
      unitOfWork: true,
      suggestions: true,
      attributeStore: true,
      products: true,
      ownReader: true,
      policy: true,
    }),
    useCaseProvider(AttributeSuggestionList, {
      unitOfWork: true,
      suggestions: true,
      attributeStore: true,
      products: true,
      policy: true,
    }),
    useCaseProvider(AttributeSuggestionApprove, {
      unitOfWork: true,
      attributeStore: true,
      suggestions: true,
      audit: true,
      clock: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      ids: true,
    }),
    useCaseProvider(AttributeSuggestionMap, {
      unitOfWork: true,
      attributeStore: true,
      suggestions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AttributeSuggestionReject, {
      unitOfWork: true,
      attributeStore: true,
      suggestions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendBrandProposalMail, {
      unitOfWork: true,
      brands: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      mailSettings: true,
    }),
    useCaseProvider(SendAttributeSuggestionNotices, {
      unitOfWork: true,
      suggestions: true,
      attributeStore: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      mailSettings: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(OwnVariantRequestCreate, {
      unitOfWork: true,
      offers: true,
      products: true,
      workingCopies: true,
      revisions: true,
      attributes: true,
      variantRequests: true,
      eligibility: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnTopicSuggest, {
      unitOfWork: true,
      products: true,
      topics: true,
      topicSuggestions: true,
      eligibility: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnVariantRequestsList, {
      unitOfWork: true,
      variantRequests: true,
      products: true,
      attributes: true,
      attributeStore: true,
      policy: true,
    }),
    useCaseProvider(VariantRequestList, {
      unitOfWork: true,
      variantRequests: true,
      products: true,
      workingCopies: true,
      revisions: true,
      attributes: true,
      attributeStore: true,
      sellerNames: true,
      policy: true,
      platformEditProbe: true,
    }),
    useCaseProvider(VariantRequestApprove, {
      unitOfWork: true,
      variantRequests: true,
      products: true,
      workingCopies: true,
      revisions: true,
      saveDraft: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(VariantRequestMap, {
      unitOfWork: true,
      variantRequests: true,
      products: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(VariantRequestDecline, {
      unitOfWork: true,
      variantRequests: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendVariantRequestNotices, {
      unitOfWork: true,
      variantRequests: true,
      products: true,
      attributes: true,
      attributeStore: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      mailSettings: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(OwnTopicSuggestionsList, {
      unitOfWork: true,
      topicSuggestions: true,
      topicReader: true,
      products: true,
      ownReader: true,
      policy: true,
    }),
    useCaseProvider(TopicSuggestionList, {
      unitOfWork: true,
      topicSuggestions: true,
      products: true,
      policy: true,
      topicManageProbe: true,
    }),
    useCaseProvider(TopicSuggestionApprove, {
      unitOfWork: true,
      topicSuggestions: true,
      topics: true,
      audit: true,
      clock: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      ids: true,
    }),
    useCaseProvider(TopicSuggestionMap, {
      unitOfWork: true,
      topicSuggestions: true,
      topics: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(TopicSuggestionReject, {
      unitOfWork: true,
      topicSuggestions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendTopicSuggestionNotices, {
      unitOfWork: true,
      topicSuggestions: true,
      topicReader: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      mailSettings: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(ExpireRelaxationRequests, {
      unitOfWork: true,
      relaxations: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AttributeDefinitionPublish, {
      unitOfWork: true,
      attributeStore: true,
      policy: true,
      audit: true,
      matcher: true,
      claimLocales: true,
    }),
    useCaseProvider(AttributeDefinitionDiscard, {
      review: true,
      proposer: true,
      unitOfWork: true,
      attributeStore: true,
      policy: true,
      audit: true,
    }),
    useCaseProvider(FeatureSetCreate, {
      review: true,
      proposer: true,
      unitOfWork: true,
      featureSetStore: true,
      attributeAdminReader: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(FeatureSetEdit, {
      unitOfWork: true,
      featureSetStore: true,
      attributeAdminReader: true,
      relaxations: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryAttributeLinksSet, {
      unitOfWork: true,
      linkStore: true,
      attributeAdminReader: true,
      audit: true,
      clock: true,
      ids: true,
      review: true,
    }),
    useCaseProvider(CategoryAttributeLinksGet, {
      unitOfWork: true,
      linkStore: true,
      treeReader: true,
      attributeAdminReader: true,
      review: true,
    }),
    useCaseProvider(ProductsMissingDetailsList, {
      unitOfWork: true,
      detailsGapReader: true,
      attributes: true,
      policy: true,
      familyResolver: true,
      emailStore: true,
      attributeEditProbe: true,
    }),
    useCaseProvider(ProductsMissingDetailsExport, {
      unitOfWork: true,
      detailsGapReader: true,
      attributes: true,
      policy: true,
      familyResolver: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(FeatureSetAdminGet, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
    }),
    ...[
      CategoryEditProbe,
      CategoryRestructureProbe,
      CategoryImportProbe,
      CategoryTaxManageProbe,
    ].map((probe): FactoryProvider => ({
      provide: probe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new probe(gate),
    })),
    {
      provide: CATEGORY_ACTION_PROBES,
      inject: [
        CategoryEditProbe,
        CategoryRestructureProbe,
        CategoryImportProbe,
        ProductApproveProbe,
      ],
      useFactory: (
        edit: CategoryEditProbe,
        restructure: CategoryRestructureProbe,
        importing: CategoryImportProbe,
        productApprove: ProductApproveProbe,
      ): CategoryActionProbes => ({ edit, restructure, importing, productApprove }),
    },
    useCaseProvider(CategoryAdminTree, {
      unitOfWork: true,
      adminCategoryReader: true,
      policy: true,
      categoryProbes: true,
      linkStore: true,
      attributeAdminReader: true,
      review: true,
    }),
    useCaseProvider(CategoryAdminGet, {
      unitOfWork: true,
      adminCategoryReader: true,
      policy: true,
      categoryProbes: true,
      review: true,
      store: true,
      moveStore: true,
    }),
    useCaseProvider(CategoryImpact, {
      unitOfWork: true,
      adminCategoryReader: true,
      linkStore: true,
      store: true,
      restructure: true,
      policy: true,
      retirement: true,
      taxRules: true,
      categoryProbes: true,
    }),
    useCaseProvider(CategoryImportDryRun, {
      adminCategoryReader: true,
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      importParsers: true,
    }),
    useCaseProvider(CategoryImportApply, {
      adminCategoryReader: true,
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      importParsers: true,
    }),
    useCaseProvider(CategoryTreeExport, {
      unitOfWork: true,
      store: true,
      policy: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(CategoryCreate, {
      review: true,
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryEditDetails, {
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      review: true,
    }),
    ...REVERTERS.flatMap(([kind, Reverter]) => {
      const token = Symbol(`CATALOG_REVERTER:${kind}`);
      return [
        {
          provide: token,
          inject: REVERT_PORTS.map(([, port]) => port),
          useFactory: (...values: unknown[]) =>
            new Reverter(
              Object.fromEntries(
                REVERT_PORTS.map(([name], index) => [name, values[index]]),
              ) as unknown as CatalogueRevertDependencies,
            ),
        },
        CATALOG_SYSTEM_CHANGES.reverter(kind, CATALOGUE_REVIEW_AREA, token),
      ];
    }),
    ...STRUCTURE_REVERTERS.flatMap(([kind, build]) => {
      const token = Symbol(`CATALOG_REVERTER:${kind}`);
      return [
        structureProvider(token, build),
        CATALOG_SYSTEM_CHANGES.reverter(kind, CATALOGUE_REVIEW_AREA, token),
      ];
    }),
    ...APPLIERS.flatMap(([kind, permission, build]) => {
      const token = Symbol(`CATALOG_APPLIER:${kind}`);
      return [
        structureProvider(token, build),
        CATALOG_SYSTEM_CHANGES.applier(kind, CATALOGUE_REVIEW_AREA, permission, token),
      ];
    }),
    useCaseProvider(CategoryReorder, {
      review: true,
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryHide, {
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryShow, {
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryChangeSlug, {
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryDiscard, {
      review: true,
      proposer: true,
      contentFilter: true,
      unitOfWork: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryImageSet, {
      unitOfWork: true,
      categoryImages: true,
      categories: true,
      imageProcessor: true,
      objectStore: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryImageRemove, {
      unitOfWork: true,
      categoryImages: true,
      categories: true,
      imageProcessor: true,
      objectStore: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryAgeRulesRead, {
      unitOfWork: true,
      ageRules: true,
      ageRuleRegions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryAgeRuleSet, {
      unitOfWork: true,
      ageRules: true,
      ageRuleRegions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryAgeRuleRemove, {
      unitOfWork: true,
      ageRules: true,
      ageRuleRegions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CategoryImageRead, {
      unitOfWork: true,
      categoryImages: true,
      objectStore: true,
    }),
    useCaseProvider(CategoryMove, {
      ...RESTRUCTURE_DEPS,
      stepUp: true,
      taxProbe: true,
      secondAdmin: true,
    }),
    useCaseProvider(CategoryMoveTaxDraft, CATEGORY_TAX_DRAFT_PORTS),
    useCaseProvider(CategoryMerge, RESTRUCTURE_DEPS),
    useCaseProvider(CategoryArchive, RESTRUCTURE_DEPS),
    useCaseProvider(ReportRetiredCategories, { unitOfWork: true, retirement: true }),
    useCaseProvider(BrandGet, {
      policy: true,
      unitOfWork: true,
      brandReader: true,
      brands: true,
      brandImages: true,
      sellerNames: true,
    }),
    useCaseProvider(BrandHistory, {
      unitOfWork: true,
      brandReader: true,
      auditTrail: true,
      actors: true,
    }),
    useCaseProvider(BrandImageUpload, {
      unitOfWork: true,
      brandImages: true,
      brandImageProcessor: true,
      objectStore: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(PublicCategoryImageView, {
      unitOfWork: true,
      categoryImages: true,
      objectStore: true,
    }),
    useCaseProvider(BrandImageView, { unitOfWork: true, brandImages: true, objectStore: true }),
    // Brands upgrade PR 3.1: the languages of the Translations tab and the page's one Save.
    useCaseProvider(BrandLanguages, { contentLanguages: true }),
    useCaseProvider(BrandPageSave, {
      unitOfWork: true,
      brandImages: true,
      brands: true,
      clock: true,
      audit: true,
      contentFilter: true,
      policy: true,
    }),
    useCaseProvider(BrandAliasesSet, { unitOfWork: true, brands: true, clock: true, audit: true }),
    useCaseProvider(BrandCreate, {
      policy: true,
      unitOfWork: true,
      brandImages: true,
      brands: true,
      clock: true,
      audit: true,
      ids: true,
      contentFilter: true,
    }),
    useCaseProvider(BrandEdit, {
      unitOfWork: true,
      brandImages: true,
      brands: true,
      clock: true,
      audit: true,
      contentFilter: true,
    }),
    useCaseProvider(BrandArchive, {
      unitOfWork: true,
      brands: true,
      merges: true,
      clock: true,
      audit: true,
      outbox: true,
    }),
    useCaseProvider(BrandApprove, {
      unitOfWork: true,
      brands: true,
      clock: true,
      audit: true,
      outbox: true,
    }),
    useCaseProvider(BrandMerge, {
      unitOfWork: true,
      brands: true,
      merges: true,
      clock: true,
      audit: true,
      outbox: true,
      ids: true,
    }),
    // Brands upgrade PR 2.1: merge records, Undo, the impact box and the held seller notice.
    useCaseProvider(BrandMergeUndo, {
      unitOfWork: true,
      brands: true,
      merges: true,
      clock: true,
      audit: true,
      outbox: true,
    }),
    // Brands upgrade PR 2.3: Restore, the archive question's numbers and the release job.
    useCaseProvider(BrandRestore, {
      unitOfWork: true,
      brands: true,
      clock: true,
      audit: true,
      outbox: true,
    }),
    useCaseProvider(BrandArchiveImpact, { unitOfWork: true, merges: true }),
    useCaseProvider(BrandSimilar, { unitOfWork: true, brandReader: true }),
    useCaseProvider(ReleaseArchivedBrandProducts, { unitOfWork: true, brands: true }),
    useCaseProvider(BrandMergeImpact, {
      unitOfWork: true,
      brands: true,
      merges: true,
      contentUses: true,
    }),
    { provide: BRAND_CONTENT_USES, inject: [], useFactory: () => new ContentUsesRegistry() },
    useCaseProvider(BrandMerges, {
      unitOfWork: true,
      brands: true,
      merges: true,
      clock: true,
      actors: true,
    }),
    useCaseProvider(SendBrandMergeNotices, {
      unitOfWork: true,
      brands: true,
      merges: true,
      clock: true,
      outbox: true,
    }),
    useCaseProvider(PurgeBrandMergeMoves, { unitOfWork: true, merges: true, clock: true }),
    useCaseProvider(BrandMergeQueueList, { unitOfWork: true, brandReader: true }),
    useCaseProvider(BrandBulk, {
      unitOfWork: true,
      brandReader: true,
      brandApprove: true,
      brandArchive: true,
      brandEdit: true,
      brandMerge: true,
    }),
    useCaseProvider(BrandMergeQueueDismiss, {
      unitOfWork: true,
      brands: true,
      clock: true,
      audit: true,
    }),
    useCaseProvider(OwnBrandPick, { unitOfWork: true, brandPicker: true }),
    useCaseProvider(OwnBrandProposals, { unitOfWork: true, brandReader: true, brands: true }),
    useCaseProvider(AdminBrandPick, { unitOfWork: true, brandPicker: true }),
    useCaseProvider(UnlinkedBrandNamesList, {
      unitOfWork: true,
      unlinkedNames: true,
      brandEditProbe: true,
    }),
    useCaseProvider(UnlinkedBrandNamesExport, {
      unitOfWork: true,
      unlinkedNames: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(UnlinkedBrandNameLink, {
      unitOfWork: true,
      brands: true,
      unlinkedNames: true,
      clock: true,
      audit: true,
    }),
    useCaseProvider(UnlinkedBrandNamesIgnore, {
      unitOfWork: true,
      unlinkedNames: true,
      ids: true,
      clock: true,
      audit: true,
    }),
    useCaseProvider(OwnBrandPropose, {
      policy: true,
      unitOfWork: true,
      brands: true,
      brandReader: true,
      eligibility: true,
      clock: true,
      ids: true,
      audit: true,
      contentFilter: true,
    }),
    useCaseProvider(OwnCategoryPropose, {
      unitOfWork: true,
      contentFilter: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      capability: true,
      proposalPolicy: true,
      eligibility: true,
      counters: true,
      counterKeys: true,
      sellerCategories: true,
    }),
    useCaseProvider(OwnCategoryProposalCancel, {
      unitOfWork: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnCategoryProposalsList, {
      unitOfWork: true,
      shelves: true,
      capability: true,
      proposalPolicy: true,
    }),
    useCaseProvider(CategoryProposalList, { unitOfWork: true, shelves: true, sellerNames: true }),
    useCaseProvider(CategoryProposalApprove, {
      unitOfWork: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      capability: true,
      policy: true,
    }),
    useCaseProvider(CategoryProposalReject, {
      unitOfWork: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SellerCategoryAdminList, { unitOfWork: true, shelves: true }),
    useCaseProvider(SellerCategoryPromote, {
      unitOfWork: true,
      contentFilter: true,
      store: true,
      categories: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      shelves: true,
    }),
    useCaseProvider(SellerCategoryMerge, {
      unitOfWork: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnOfferSetShelf, { unitOfWork: true, shelves: true, clock: true }),
    useCaseProvider(CancelPendingProposals, {
      unitOfWork: true,
      shelves: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(BrandProductIdsQuery, { unitOfWork: true, brandReader: true }),
    useCaseProvider(ShowcaseBrandsQuery, { unitOfWork: true, brandReader: true }),
    useCaseProvider(ShowcaseBrandsSystemQuery, { unitOfWork: true, brandReader: true }),
    useCaseProvider(PublicBrandQuery, {
      unitOfWork: true,
      brandReader: true,
      merges: true,
      marketLocales: true,
      clock: true,
    }),
    useCaseProvider(PublicBrandsAzQuery, { unitOfWork: true, brandReader: true }),
    useCaseProvider(PublicPhotoTileQuery, { unitOfWork: true, photoStudio: true }),
    useCaseProvider(PlatformProductCreate, {
      unitOfWork: true,
      products: true,
      attributes: true,
      policy: true,
      productTypes: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnOfferCreateOnPlatformProduct, {
      unitOfWork: true,
      products: true,
      revisions: true,
      offers: true,
      eligibility: true,
      allowedTypes: true,
      sellerCategories: true,
      check: true,
      save: true,
      policy: true,
      contentFilter: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnOfferEdit, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      check: true,
      save: true,
      policy: true,
      contentFilter: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      editReview: true,
      counterWindows: true,
      counterKeys: true,
      postReviews: true,
      ids: true,
    }),
    useCaseProvider(OwnOfferSetHandling, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      save: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      editReview: true,
    }),
    useCaseProvider(OwnOfferRecordAttestation, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      save: true,
      claims: true,
      evaluator: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferSubmit, {
      unitOfWork: true,
      offers: true,
      products: true,
      eligibility: true,
      allowedTypes: true,
      check: true,
      reviewInputs: true,
      referrals: true,
      audit: true,
      outbox: true,
      claims: true,
      evaluator: true,
      clock: true,
      ids: true,
      probation: true,
      sampler: true,
      postReviews: true,
      counterWindows: true,
      counterKeys: true,
    }),
    // The submit's rules as a dry run (slice 7b): reads and the preview counters only.
    useCaseProvider(OwnOfferSubmitPreview, {
      unitOfWork: true,
      offers: true,
      products: true,
      eligibility: true,
      allowedTypes: true,
      evaluator: true,
      reviewInputs: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferAddTag, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      save: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      ids: true,
      editReview: true,
    }),
    useCaseProvider(OwnOfferRemoveTag, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferRemoveSuspendedTag, {
      unitOfWork: true,
      offers: true,
      eligibility: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferSetSellUnits, {
      unitOfWork: true,
      offers: true,
      sellUnits: true,
      eligibility: true,
      save: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferDelete, {
      unitOfWork: true,
      offers: true,
      products: true,
      outbox: true,
      clock: true,
      editReview: true,
    }),
    useCaseProvider(OfferApprove, {
      unitOfWork: true,
      offers: true,
      products: true,
      eligibility: true,
      allowedTypes: true,
      check: true,
      outbox: true,
      clock: true,
      claims: true,
      evaluator: true,
      probation: true,
      offerChecklist: true,
      reviewActivities: true,
      activityReader: true,
    }),
    // Business activities v2, phase 5: the review checklist of a seller's first Offer.
    useCaseProvider(OfferReviewChecklistRead, {
      unitOfWork: true,
      offers: true,
      offerChecklist: true,
      reviewActivities: true,
      activityReader: true,
    }),
    useCaseProvider(OfferRequestChanges, {
      unitOfWork: true,
      offers: true,
      outbox: true,
      clock: true,
      probation: true,
    }),
    // Risk-based Offer approval slice 4: a seller's standing, and the category flags (R7, R0).
    useCaseProvider(ViewSellerReviewStanding, {
      unitOfWork: true,
      standings: true,
      sellerFlags: true,
      reviewInputs: true,
    }),
    useCaseProvider(OwnReviewStanding, {
      unitOfWork: true,
      standings: true,
      sellerFlags: true,
      reviewInputs: true,
    }),
    useCaseProvider(ViewCategoryOfferReviewFlags, { unitOfWork: true, categoryFlags: true }),
    useCaseProvider(ChangeCategoryAlwaysReview, CATEGORY_OFFER_REVIEW_FLAG_CHANGE_PORTS),
    useCaseProvider(ChangeCategoryReviewStop, CATEGORY_OFFER_REVIEW_FLAG_CHANGE_PORTS),
    useCaseProvider(ViewPhotoCutout, PHOTO_CUTOUT_PORTS),
    useCaseProvider(SetPhotoCutout, PHOTO_CUTOUT_PORTS),
    useCaseProvider(ViewPhotoStudioSettings, PHOTO_CUTOUT_PORTS),
    useCaseProvider(SetPhotoStudioSettings, PHOTO_CUTOUT_PORTS),
    useCaseProvider(ViewPhotoStudioReprocess, { ...PHOTO_CUTOUT_PORTS, ids: true }),
    useCaseProvider(StartPhotoStudioReprocess, { ...PHOTO_CUTOUT_PORTS, ids: true }),
    useCaseProvider(CheckPhotoMark, { unitOfWork: true, photoMarks: true }),
    useCaseProvider(AdminOfferChangeApprove, {
      unitOfWork: true,
      offers: true,
      pendingChanges: true,
      eligibility: true,
      check: true,
      claims: true,
      evaluator: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AdminOfferChangeRequestChanges, {
      unitOfWork: true,
      offers: true,
      pendingChanges: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminOfferChangeReject, {
      unitOfWork: true,
      offers: true,
      pendingChanges: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnOfferWithdrawChange, {
      unitOfWork: true,
      offers: true,
      pendingChanges: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminOfferChangesList, {
      unitOfWork: true,
      pendingChanges: true,
      offers: true,
      ownReader: true,
      policy: true,
      sellerNames: true,
      storeSearch: true,
      productApproveProbe: true,
    }),
    // Risk-based Offer approval slice 5: the Edits list's export, one change with its live
    // values, and the stop banner's counts.
    useCaseProvider(AdminOfferChangesExport, { changes: true, sheetWriter: true, clock: true }),
    useCaseProvider(AdminOfferChangeView, {
      unitOfWork: true,
      pendingChanges: true,
      offers: true,
      ownReader: true,
      policy: true,
      sellerNames: true,
      productApproveProbe: true,
    }),
    // Risk-based Offer approval slice 6: the post-publication review list.
    useCaseProvider(OfferPostReviewRefer, {
      unitOfWork: true,
      offers: true,
      postReviews: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AdminOfferPostReviewsList, {
      unitOfWork: true,
      postReviews: true,
      offers: true,
      ownReader: true,
      policy: true,
      sellerNames: true,
      storeSearch: true,
      productApproveProbe: true,
      deleteProbe: true,
    }),
    useCaseProvider(AdminOfferPostReviewsExport, {
      postReviewsList: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(AdminOfferPostReviewView, {
      unitOfWork: true,
      postReviews: true,
      offers: true,
      ownReader: true,
      policy: true,
      sellerNames: true,
      productApproveProbe: true,
      deleteProbe: true,
    }),
    useCaseProvider(AdminOfferPostReviewApprove, {
      unitOfWork: true,
      postReviews: true,
      audit: true,
      clock: true,
    }),
    // Diet and allergen DA2: the Diet review queue.
    useCaseProvider(DietReviewIntake, {
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      dietSampler: true,
      ids: true,
      clock: true,
    }),
    // DA2 part 4: the "last verified" date of food facts and its confirmation.
    useCaseProvider(FoodVerificationIntake, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      clock: true,
    }),
    useCaseProvider(SendFoodFactsReminders, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      outbox: true,
      clock: true,
    }),
    // Retention and erasure of the buyers' diet reports (FE-20261220-diet-report-retention-erasure).
    useCaseProvider(PurgeDietReports, {
      unitOfWork: true,
      dietReports: true,
      retention: true,
      clock: true,
    }),
    dietReportRetentionCounterProvider,
    // Seller sign-up PR 0.6b: what the purge of abandoned applications asks and deletes.
    useCaseProvider(SellerDraftWorkQuery, { unitOfWork: true, sellerDrafts: true }),
    {
      provide: CATALOG_SELLER_DRAFTS_FACADE,
      inject: [SellerDraftWorkQuery],
      useFactory: (work: SellerDraftWorkQuery): CatalogSellerDraftsFacade => ({
        sellerDraftWork: (context, sellerIds) => work.execute(context, { sellerIds }),
      }),
    },
    useCaseProvider(PurgeSellerDrafts, {
      unitOfWork: true,
      purgeMark: true,
      sellerDrafts: true,
      sellerOfferTexts: true,
      products: true,
      offers: true,
      offerFinder: true,
      workingCopies: true,
      sellUnits: true,
      images: true,
      objectStore: true,
      outbox: true,
      clock: true,
    }),
    registerSubscriptionsFrom('catalog', [PurgeSellerDrafts], (purge: PurgeSellerDrafts) =>
      sellerFilePurgedSubscriptions(purge),
    ),
    useCaseProvider(ForgetDietReporter, { unitOfWork: true, dietReports: true }),
    {
      provide: CATALOG_PRIVACY_FACADE,
      inject: [ForgetDietReporter],
      useFactory: (forget: ForgetDietReporter): CatalogPrivacyFacade => ({
        forgetDietReporter: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
    useCaseProvider(OwnFoodVerification, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      clock: true,
    }),
    useCaseProvider(OwnFoodFactsConfirm, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      clock: true,
    }),
    useCaseProvider(PlatformFoodVerification, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      clock: true,
    }),
    useCaseProvider(PlatformFoodFactsConfirm, {
      unitOfWork: true,
      dietSources: true,
      foodVerifications: true,
      clock: true,
    }),
    useCaseProvider(AdminDietReviewsList, {
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      policy: true,
      sellerNames: true,
      storeSearch: true,
    }),
    useCaseProvider(AdminDietReviewsExport, {
      dietReviewsList: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(AdminDietReviewsBulkApprove, {
      dietReviewApprove: true,
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      policy: true,
    }),
    useCaseProvider(AdminDietReviewView, {
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      dietReports: true,
      policy: true,
      sellerNames: true,
      productApproveProbe: true,
      clock: true,
    }),
    useCaseProvider(AdminDietReviewApprove, {
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(AdminDietReviewReject, {
      unitOfWork: true,
      dietReviews: true,
      dietSources: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(AdminOfferPostReviewTakeDown, {
      unitOfWork: true,
      postReviews: true,
      offers: true,
      pendingChanges: true,
      editReview: true,
      probation: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(AdminOfferPostReviewsBulkApprove, {
      postReviewApprove: true,
      unitOfWork: true,
      postReviews: true,
      offers: true,
      ownReader: true,
      policy: true,
    }),
    useCaseProvider(OfferReviewStopsView, {
      unitOfWork: true,
      categoryFlags: true,
      stops: true,
    }),
    useCaseProvider(ReviewQueueList, {
      unitOfWork: true,
      offers: true,
      ownReader: true,
      policy: true,
      sellerNames: true,
      storeSearch: true,
      gtinRegistry: true,
      productApproveProbe: true,
      queueFacts: true,
    }),
    useCaseProvider(ReviewQueueExport, {
      reviewQueue: true,
      sheetWriter: true,
      clock: true,
    }),
    // Request C-7 (design 6.5): the count before a vocabulary change.
    useCaseProvider(ClaimTermsImpactCount, {
      unitOfWork: true,
      impactReader: true,
      candidateMatcher: true,
      counters: true,
      counterKeys: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(AdminCustomVariantLabels, {
      unitOfWork: true,
      customVariantLabelsReader: true,
      policy: true,
    }),
    // Variants V6: the admin Catalogue > Variants page.
    useCaseProvider(AdminVariantTypesList, {
      unitOfWork: true,
      variantAdminReader: true,
      policy: true,
    }),
    useCaseProvider(AdminVariantTypeGet, {
      unitOfWork: true,
      variantAdminReader: true,
      policy: true,
    }),
    useCaseProvider(VariantTypeSettingsEdit, {
      unitOfWork: true,
      variantAdminReader: true,
      variantTypeSettings: true,
      policy: true,
      matcher: true,
      claimLocales: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AdminVariantsList, {
      unitOfWork: true,
      variantAdminReader: true,
      policy: true,
    }),
    useCaseProvider(AdminVariantIssueCounts, {
      unitOfWork: true,
      variantAdminReader: true,
      policy: true,
    }),
    useCaseProvider(AdminVariantsExport, {
      unitOfWork: true,
      variantAdminReader: true,
      adminVariantsReader: true,
      policy: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(AttributeFilesExport, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(AttributeImportCheck, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      importParsers: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(AttributeImportRun, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      importParsers: true,
      counters: true,
      counterKeys: true,
      attributeCreate: true,
      attributeEdit: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ProductPauseProbe, {}),
    useCaseProvider(ProductDeleteProbe, {}),
    useCaseProvider(PlatformProductRetireProbe, {}),
    useCaseProvider(PlatformProductEditProbe, {}),
    useCaseProvider(AttributeEditProbe, {}),
    useCaseProvider(AttributeRestructureProbe, {}),
    useCaseProvider(BrandEditProbe, {}),
    useCaseProvider(ProductApproveProbe, {}),
    useCaseProvider(VariantRequestBulkDecide, { variantApprove: true, variantDecline: true }),
    useCaseProvider(AttributeSuggestionBulkDecide, {
      attributeApprove: true,
      attributeReject: true,
      suggestions: true,
      policy: true,
      unitOfWork: true,
    }),
    useCaseProvider(TopicSuggestionBulkDecide, { topicApprove: true, topicReject: true }),
    useCaseProvider(CategoryProposalBulkDecide, { proposalApprove: true, proposalReject: true }),
    useCaseProvider(ReviewQueueBulkDecide, {
      revisionApprove: true,
      revisionRequestChanges: true,
      offerApprove: true,
      offerRequestChanges: true,
      unitOfWork: true,
      offers: true,
      queueFacts: true,
      ownReader: true,
      policy: true,
      stops: true,
      sellerFlags: true,
      categoryFlags: true,
      categoryPaths: true,
    }),
    useCaseProvider(BusinessActivityEditProbe, {}),
    useCaseProvider(TopicManageProbe, {}),
    useCaseProvider(OwnProductEditProbe, {}),
    useCaseProvider(AdminProductsList, {
      unitOfWork: true,
      adminProductsReader: true,
      policy: true,
      sellerNames: true,
      pauseProbe: true,
      deleteProbe: true,
      retireProbe: true,
      platformEditProbe: true,
    }),
    useCaseProvider(PlatformImportCheck, {
      unitOfWork: true,
      treeReader: true,
      attributes: true,
      familyResolver: true,
      policy: true,
      taxRules: true,
      productTypes: true,
      importJobs: true,
      importFiles: true,
      importParsers: true,
      counters: true,
      counterKeys: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(PlatformImportStart, {
      unitOfWork: true,
      importJobs: true,
      authorisation: true,
      counters: true,
      counterKeys: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(PlatformImportRead, { unitOfWork: true, importJobs: true }),
    useCaseProvider(PlatformImportReport, { unitOfWork: true, importJobs: true, clock: true }),
    useCaseProvider(PlatformImportTemplate, {
      unitOfWork: true,
      attributeAdminReader: true,
      policy: true,
      sheetWriter: true,
    }),
    useCaseProvider(PlatformImportDiscard, {
      unitOfWork: true,
      importJobs: true,
      importFiles: true,
      clock: true,
    }),
    useCaseProvider(PlatformImportResume, { unitOfWork: true, importJobs: true, clock: true }),
    useCaseProvider(PlatformImportPhotos, { unitOfWork: true, importJobs: true, photoJobs: true }),
    useCaseProvider(PlatformImportAddPhoto, {
      unitOfWork: true,
      importJobs: true,
      photoJobs: true,
      photoStore: true,
      imageProcessor: true,
      clock: true,
    }),
    portVariantProvider(
      PLATFORM_IMPORT_IMAGE_UPLOAD,
      PlatformProductImageUpload,
      {
        unitOfWork: true,
        products: true,
        images: true,
        imageProcessor: true,
        photoStudio: true,
        studioPriority: true,
        objectStore: true,
        save: true,
        clock: true,
        ids: true,
      },
      { save: NO_SAVE_BUDGET, studioPriority: 1 },
    ),
    useCaseProvider(PlatformImportRun, {
      unitOfWork: true,
      treeReader: true,
      attributes: true,
      familyResolver: true,
      policy: true,
      taxRules: true,
      productTypes: true,
      importJobs: true,
      importFiles: true,
      importParsers: true,
      products: true,
      outbox: true,
      clock: true,
      jobContexts: true,
      platformCreate: true,
      rowSave: true,
      rowSubmit: true,
      photoJobs: true,
      photoStore: true,
      imageUpload: true,
      imageList: true,
    }),
    useCaseProvider(CategoryMoveProducts, {
      review: true,
      proposer: true,
      unitOfWork: true,
      adminCategoryReader: true,
      moveStore: true,
      policy: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CategoryMoveProductsProgress, { unitOfWork: true, moveStore: true }),
    useCaseProvider(CategoryMoveProductsRun, {
      unitOfWork: true,
      moveStore: true,
      products: true,
      revisions: true,
      familyResolver: true,
      adminCategoryReader: true,
      policy: true,
      offers: true,
      requests: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
      ownerContacts: true,
      mailSettings: true,
      mailTransport: true,
      mailTexts: true,
      sellerCategories: true,
    }),
    useCaseProvider(PlatformImportRowSave, { saveDraft: true }),
    useCaseProvider(PlatformImportRowSubmit, { submit: true, authorisation: true }),
    useCaseProvider(PlatformImportPurge, {
      unitOfWork: true,
      importJobs: true,
      importFiles: true,
      clock: true,
    }),
    // The seller import (catalog design 14c).
    portVariantProvider(
      OWN_IMPORT_PRODUCT_CREATE,
      OwnProductCreate,
      {
        unitOfWork: true,
        products: true,
        offers: true,
        check: true,
        attributes: true,
        eligibility: true,
        drafting: true,
        allowedTypes: true,
        save: true,
        policy: true,
        contentFilter: true,
        productTypes: true,
        outbox: true,
        clock: true,
        ids: true,
      },
      { save: NO_SAVE_BUDGET },
    ),
    portVariantProvider(
      OWN_IMPORT_OFFER_CREATE,
      OwnOfferCreateOnPlatformProduct,
      {
        unitOfWork: true,
        products: true,
        revisions: true,
        offers: true,
        eligibility: true,
        allowedTypes: true,
        sellerCategories: true,
        check: true,
        save: true,
        policy: true,
        contentFilter: true,
        outbox: true,
        clock: true,
        ids: true,
      },
      { save: NO_SAVE_BUDGET },
    ),
    portVariantProvider(
      OWN_IMPORT_OFFER_EDIT,
      OwnOfferEdit,
      {
        unitOfWork: true,
        offers: true,
        eligibility: true,
        check: true,
        save: true,
        policy: true,
        contentFilter: true,
        claims: true,
        evaluator: true,
        outbox: true,
        clock: true,
        editReview: true,
        counterWindows: true,
        counterKeys: true,
        postReviews: true,
        ids: true,
      },
      { save: NO_SAVE_BUDGET },
      ['import-row'],
    ),
    portVariantProvider(
      OWN_IMPORT_IMAGE_UPLOAD,
      OwnProductImageUpload,
      {
        unitOfWork: true,
        products: true,
        images: true,
        imageProcessor: true,
        photoStudio: true,
        studioPriority: true,
        objectStore: true,
        eligibility: true,
        drafting: true,
        save: true,
        clock: true,
        ids: true,
      },
      { save: NO_SAVE_BUDGET, studioPriority: 1 },
    ),
    {
      provide: OwnImportRowCreate,
      inject: [USE_CASE_GATE, OWN_IMPORT_PRODUCT_CREATE],
      useFactory: (gate: UseCaseGate, create: OwnProductCreate) =>
        new OwnImportRowCreate(gate, { create }),
    },
    {
      provide: OwnImportRowOfferCreate,
      inject: [USE_CASE_GATE, OWN_IMPORT_OFFER_CREATE],
      useFactory: (gate: UseCaseGate, create: OwnOfferCreateOnPlatformProduct) =>
        new OwnImportRowOfferCreate(gate, { create }),
    },
    {
      provide: OwnImportRowOfferEdit,
      inject: [USE_CASE_GATE, OWN_IMPORT_OFFER_EDIT],
      useFactory: (gate: UseCaseGate, edit: OwnOfferEdit) =>
        new OwnImportRowOfferEdit(gate, { edit }),
    },
    useCaseProvider(OwnImportRowSave, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      revisions: true,
      saveDraft: true,
      eligibility: true,
      allowedTypes: true,
      policy: true,
    }),
    useCaseProvider(OwnImportCheck, {
      unitOfWork: true,
      treeReader: true,
      attributes: true,
      policy: true,
      taxRules: true,
      productTypes: true,
      sellerJobs: true,
      importFiles: true,
      importParsers: true,
      counters: true,
      counterKeys: true,
      importFacts: true,
      eligibility: true,
      allowedTypes: true,
      sellerCategories: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnImportStart, {
      unitOfWork: true,
      sellerJobs: true,
      eligibility: true,
      counters: true,
      counterKeys: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnImportRead, { unitOfWork: true, sellerJobs: true, clock: true }),
    useCaseProvider(OwnImportReport, { unitOfWork: true, sellerJobs: true, clock: true }),
    useCaseProvider(OwnImportTemplate, { policy: true, sheetWriter: true }),
    useCaseProvider(OwnImportDiscard, {
      unitOfWork: true,
      sellerJobs: true,
      importFiles: true,
      clock: true,
    }),
    useCaseProvider(OwnImportResume, {
      unitOfWork: true,
      sellerJobs: true,
      eligibility: true,
      clock: true,
    }),
    useCaseProvider(OwnImportAddPhoto, {
      unitOfWork: true,
      sellerJobs: true,
      products: true,
      workingCopies: true,
      revisions: true,
      saveDraft: true,
      ownImageUpload: true,
      ownImageDelete: true,
      eligibility: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(OwnImportRun, {
      unitOfWork: true,
      treeReader: true,
      attributes: true,
      policy: true,
      taxRules: true,
      productTypes: true,
      sellerJobs: true,
      importFiles: true,
      importParsers: true,
      importFacts: true,
      eligibilityStatus: true,
      allowedTypes: true,
      offers: true,
      outbox: true,
      clock: true,
      jobContexts: true,
      ownRowCreate: true,
      ownRowSave: true,
      ownRowOfferCreate: true,
      ownRowOfferEdit: true,
    }),
    useCaseProvider(OwnImportPurge, {
      unitOfWork: true,
      sellerJobs: true,
      importFiles: true,
      clock: true,
    }),
    {
      provide: SavedFilterShareCheck,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate): SavedFilterShareCheck => new SavedFilterShareCheck(gate),
    },
    useCaseProvider(SavedFiltersList, {
      unitOfWork: true,
      savedFilters: true,
      shareCheck: true,
      adminProductsReader: true,
      policy: true,
    }),
    useCaseProvider(SavedFilterCreate, {
      unitOfWork: true,
      savedFilters: true,
      shareCheck: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SavedFilterUpdate, {
      unitOfWork: true,
      savedFilters: true,
      shareCheck: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SavedFilterDelete, {
      unitOfWork: true,
      savedFilters: true,
      shareCheck: true,
      audit: true,
    }),
    {
      provide: OwnSavedFilterShareCheck,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate): OwnSavedFilterShareCheck =>
        new OwnSavedFilterShareCheck(gate),
    },
    useCaseProvider(OwnSavedFiltersList, {
      unitOfWork: true,
      sellerSavedFilters: true,
      ownShareCheck: true,
    }),
    useCaseProvider(OwnSavedFilterCreate, {
      unitOfWork: true,
      sellerSavedFilters: true,
      ownShareCheck: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnSavedFilterUpdate, {
      unitOfWork: true,
      sellerSavedFilters: true,
      ownShareCheck: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnSavedFilterDelete, {
      unitOfWork: true,
      sellerSavedFilters: true,
      ownShareCheck: true,
      audit: true,
    }),
    useCaseProvider(AdminProductPause, {
      unitOfWork: true,
      products: true,
      offers: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminProductResume, {
      unitOfWork: true,
      products: true,
      offers: true,
      outbox: true,
      audit: true,
      clock: true,
      claims: true,
      evaluator: true,
    }),
    useCaseProvider(AdminProductWithdraw, {
      unitOfWork: true,
      products: true,
      offers: true,
      outbox: true,
      audit: true,
      clock: true,
      editReview: true,
    }),
    useCaseProvider(PlatformProductRetire, {
      unitOfWork: true,
      products: true,
      offers: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminProductsBulk, {
      unitOfWork: true,
      adminProductsReader: true,
      policy: true,
      pause: true,
      resume: true,
      withdraw: true,
      retire: true,
    }),
    useCaseProvider(AdminProductsExport, {
      unitOfWork: true,
      adminProductsReader: true,
      policy: true,
      sellerNames: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(ProductRevisionApprove, {
      unitOfWork: true,
      products: true,
      revisions: true,
      eligibility: true,
      check: true,
      policy: true,
      treeReader: true,
      taxRules: true,
      taxAcceptances: true,
      ids: true,
      outbox: true,
      audit: true,
      clock: true,
      offerFinder: true,
      offers: true,
      claims: true,
      evaluator: true,
      brandAssigner: true,
    }),
    useCaseProvider(ProductRevisionRequestChanges, {
      unitOfWork: true,
      products: true,
      revisions: true,
      attributes: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductRevisionHistoryAdmin, PRODUCT_REVISION_HISTORY_PORTS),
    useCaseProvider(OwnProductRevisionHistory, PRODUCT_REVISION_HISTORY_PORTS),
    useCaseProvider(ProductRevisionAdminRead, {
      unitOfWork: true,
      products: true,
      revisions: true,
      sellerNames: true,
      gtinRegistry: true,
      topicReader: true,
      policy: true,
      treeReader: true,
      taxRules: true,
      taxAcceptances: true,
    }),
    useCaseProvider(OwnProductCreate, {
      unitOfWork: true,
      products: true,
      offers: true,
      check: true,
      attributes: true,
      eligibility: true,
      drafting: true,
      allowedTypes: true,
      save: true,
      policy: true,
      contentFilter: true,
      productTypes: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnProductSaveDraft, { saveDraft: true, eligibility: true, drafting: true }),
    useCaseProvider(OwnProductDelete, {
      unitOfWork: true,
      products: true,
      offers: true,
      offerFinder: true,
      workingCopies: true,
      sellUnits: true,
      images: true,
      objectStore: true,
      drafting: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(OwnProductSetOwnBrand, {
      unitOfWork: true,
      products: true,
      eligibility: true,
      clock: true,
    }),
    useCaseProvider(OwnProductSubmit, {
      unitOfWork: true,
      products: true,
      submit: true,
      eligibility: true,
      allowedTypes: true,
      offerFinder: true,
      offers: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnProductOptions, {
      policy: true,
      allowedTypes: true,
      unitOfWork: true,
      ownReader: true,
      products: true,
      drafting: true,
    }),
    useCaseProvider(OwnProductImageUpload, {
      unitOfWork: true,
      products: true,
      images: true,
      imageProcessor: true,
      photoStudio: true,
      studioPriority: true,
      objectStore: true,
      eligibility: true,
      drafting: true,
      save: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OwnProductImageList, { unitOfWork: true, products: true, images: true }),
    useCaseProvider(OwnProductImageRead, {
      unitOfWork: true,
      products: true,
      images: true,
      objectStore: true,
    }),
    useCaseProvider(OwnProductImageDelete, {
      unitOfWork: true,
      products: true,
      images: true,
      objectStore: true,
      drafting: true,
    }),
    useCaseProvider(OwnProductImageStudioChoice, {
      unitOfWork: true,
      products: true,
      images: true,
      clock: true,
    }),
    useCaseProvider(OwnProductImageRemoveBackground, {
      unitOfWork: true,
      products: true,
      images: true,
      photoStudio: true,
      photoStudioEntitlements: true,
      calendar: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AdminSellerPhotoStudioRead, {
      unitOfWork: true,
      photoStudio: true,
      sellerPhotoStudio: true,
      calendar: true,
      clock: true,
    }),
    useCaseProvider(OwnPhotoStudioQuotaRead, {
      unitOfWork: true,
      photoStudio: true,
      photoStudioEntitlements: true,
      calendar: true,
      clock: true,
    }),
    useCaseProvider(PlatformProductImageStudioChoice, {
      unitOfWork: true,
      products: true,
      images: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductRevisionImageList, {
      unitOfWork: true,
      revisions: true,
      images: true,
    }),
    useCaseProvider(ProductImageAdminRead, { unitOfWork: true, images: true, objectStore: true }),
    useCaseProvider(PlatformProductImageUpload, {
      unitOfWork: true,
      products: true,
      images: true,
      imageProcessor: true,
      photoStudio: true,
      studioPriority: true,
      objectStore: true,
      save: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(PlatformProductImageList, { unitOfWork: true, products: true, images: true }),
    useCaseProvider(PlatformProductImageDelete, {
      unitOfWork: true,
      products: true,
      images: true,
      objectStore: true,
      audit: true,
    }),
    useCaseProvider(ProductImageForceOriginal, {
      unitOfWork: true,
      images: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductImageLooksFine, {
      unitOfWork: true,
      images: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ProductImageStudioReprocess, {
      unitOfWork: true,
      images: true,
      photoStudio: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ProductImageTakeDown, {
      unitOfWork: true,
      images: true,
      objectStore: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SweepOrphanImages, {
      unitOfWork: true,
      images: true,
      workingCopies: true,
      objectStore: true,
      clock: true,
    }),
    useCaseProvider(ReprocessImageFormats, {
      unitOfWork: true,
      images: true,
      objectStore: true,
    }),
    useCaseProvider(ReprocessPhotoStudio, {
      unitOfWork: true,
      photoStudio: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(RunPhotoStudioJob, {
      unitOfWork: true,
      studioJobs: true,
      objectStore: true,
      clock: true,
      ids: true,
      studioRunLimits: true,
      cutoutEngine: true,
      photoStudioEntitlements: true,
      calendar: true,
    }),
    useCaseProvider(SweepOrphanImageFiles, {
      unitOfWork: true,
      images: true,
      objectStore: true,
      clock: true,
    }),
    useCaseProvider(OwnProductsList, {
      unitOfWork: true,
      ownReader: true,
      policy: true,
      ownEditProbe: true,
    }),
    useCaseProvider(OwnOffersExport, {
      unitOfWork: true,
      ownReader: true,
      policy: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(OwnProductsExport, {
      unitOfWork: true,
      ownReader: true,
      policy: true,
      sheetWriter: true,
      clock: true,
    }),
    useCaseProvider(OwnProductRead, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      revisions: true,
      ownReader: true,
      policy: true,
      suggestions: true,
      attributeStore: true,
      familyResolver: true,
      topicReader: true,
    }),
    useCaseProvider(OwnOffersList, {
      unitOfWork: true,
      ownReader: true,
      policy: true,
      ownEditProbe: true,
    }),
    useCaseProvider(OwnOfferRead, {
      unitOfWork: true,
      offers: true,
      ownReader: true,
      policy: true,
      pendingChanges: true,
      postReviews: true,
    }),
    useCaseProvider(OwnOfferReadSellUnits, {
      unitOfWork: true,
      offers: true,
      reader: true,
      labelsReader: true,
      productSellUnitFacts: true,
      policy: true,
    }),
    useCaseProvider(PlatformProductSaveDraft, { saveDraft: true }),
    useCaseProvider(PlatformProductSubmit, { submit: true }),
    useCaseProvider(PlatformProductDiscard, {
      unitOfWork: true,
      products: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(PlatformProductOptions, { policy: true, unitOfWork: true, ownReader: true }),
    useCaseProvider(OwnCategoryPicker, {
      unitOfWork: true,
      adminCategoryReader: true,
      policy: true,
      sellerCategories: true,
      drafting: true,
    }),
    useCaseProvider(OwnPlatformProductSearch, {
      unitOfWork: true,
      platformSearchReader: true,
      policy: true,
      sellerCategories: true,
    }),
    useCaseProvider(PlatformCategoryPicker, {
      unitOfWork: true,
      adminCategoryReader: true,
      policy: true,
    }),
    useCaseProvider(PlatformProductRead, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      revisions: true,
      ownReader: true,
      topicReader: true,
      policy: true,
      familyResolver: true,
    }),
    serviceProvider(AddSizes, {
      unitOfWork: true,
      products: true,
      workingCopies: true,
      revisions: true,
      offers: true,
      offerFinder: true,
      attributes: true,
      familyResolver: true,
      policy: true,
      allowedTypes: true,
      counters: true,
      counterKeys: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OwnProductAddSizes, { addSizes: true, eligibility: true }),
    useCaseProvider(PlatformProductAddSizes, { addSizes: true }),
    useCaseProvider(PlatformProductAddSizesImpact, { addSizes: true }),
    useCaseProvider(SeedCategoryTree, {
      unitOfWork: true,
      categories: true,
      seed: true,
      check: true,
      policy: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SeedAttributes, {
      unitOfWork: true,
      attributes: true,
      attributeSeed: true,
      check: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(UpgradeCoreGroups, {
      unitOfWork: true,
      featureSetStore: true,
      attributeStore: true,
      attributeAdminReader: true,
      check: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AddStartingNames, {
      unitOfWork: true,
      startingNames: true,
      certificateWords: true,
      nameFlags: true,
      namesOnceGiven: true,
      store: true,
      attributeStore: true,
      attributeAdminReader: true,
      relaxations: true,
      openReviews: true,
      check: true,
      policy: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ReevaluateTags, {
      unitOfWork: true,
      requests: true,
      offers: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      tagSelection: true,
    }),
    useCaseProvider(ReconcileTags, {
      unitOfWork: true,
      offers: true,
      claims: true,
      evaluator: true,
      outbox: true,
      clock: true,
      tagSelection: true,
    }),
    useCaseProvider(ReevaluateFromCertification, {
      unitOfWork: true,
      requests: true,
      ids: true,
      clock: true,
    }),
    registerJobsFrom(
      'catalog',
      [
        SeedCategoryTree,
        SeedAttributes,
        UpgradeCoreGroups,
        AddStartingNames,
        SeedCultures,
        SweepOrphanImages,
        SweepOrphanImageFiles,
        RunPhotoStudioJob,
        ReevaluateTags,
        ReconcileTags,
        SendOfferOwnerNotices,
        PlatformImportRun,
        CategoryMoveProductsRun,
        ProductTaxCorrectionsRun,
        PlatformImportPurge,
        OwnImportRun,
        OwnImportPurge,
        ExpireRelaxationRequests,
        SendAttributeSuggestionNotices,
        SendVariantRequestNotices,
        SendMissingDetailsEmails,
        SendTopicSuggestionNotices,
        SendFoodFactsReminders,
        PurgeDietReports,
        SendBrandMergeNotices,
        PurgeBrandMergeMoves,
        ReleaseArchivedBrandProducts,
      ],
      (
        categories: SeedCategoryTree,
        attributes: SeedAttributes,
        coreUpgrade: UpgradeCoreGroups,
        startingNames: AddStartingNames,
        cultures: SeedCultures,
        sweep: SweepOrphanImages,
        sweepFiles: SweepOrphanImageFiles,
        photoStudio: RunPhotoStudioJob,
        reevaluate: ReevaluateTags,
        reconcile: ReconcileTags,
        notices: SendOfferOwnerNotices,
        importRun: PlatformImportRun,
        categoryMoves: CategoryMoveProductsRun,
        taxCorrections: ProductTaxCorrectionsRun,
        importPurge: PlatformImportPurge,
        sellerRun: OwnImportRun,
        sellerPurge: OwnImportPurge,
        expireRelaxations: ExpireRelaxationRequests,
        suggestionNotices: SendAttributeSuggestionNotices,
        variantRequestNotices: SendVariantRequestNotices,
        missingDetailsEmails: SendMissingDetailsEmails,
        topicSuggestionNotices: SendTopicSuggestionNotices,
        foodFactsReminders: SendFoodFactsReminders,
        dietReportPurge: PurgeDietReports,
        brandMergeNotices: SendBrandMergeNotices,
        brandMergeMovesPurge: PurgeBrandMergeMoves,
        archivedBrandRelease: ReleaseArchivedBrandProducts,
      ) => [
        seedCategoryTreeJob(categories),
        seedAttributesJob(attributes, coreUpgrade),
        upgradeCoreGroupsJob(coreUpgrade),
        addStartingNamesJob(startingNames),
        seedCulturesJob(cultures),
        sweepOrphanImagesJob(sweep),
        sweepOrphanImageFilesJob(sweepFiles),
        runPhotoStudioJobJob(photoStudio),
        reevaluateTagsJob(reevaluate),
        reconcileTagsJob(reconcile),
        sendOfferOwnerNoticesJob(notices),
        platformImportRunJob(importRun),
        runCategoryProductMovesJob(categoryMoves),
        runProductTaxCorrectionsJob(taxCorrections),
        purgePlatformImportsJob(importPurge),
        ownImportRunJob(sellerRun),
        purgeSellerImportsJob(sellerPurge),
        expireRelaxationRequestsJob(expireRelaxations),
        sendAttributeSuggestionNoticesJob(suggestionNotices),
        sendVariantRequestNoticesJob(variantRequestNotices),
        sendMissingDetailsEmailsJob(missingDetailsEmails),
        sendTopicSuggestionNoticesJob(topicSuggestionNotices),
        sendFoodFactsRemindersJob(foodFactsReminders),
        purgeDietReportsJob(dietReportPurge),
        sendBrandMergeNoticesJob(brandMergeNotices),
        purgeBrandMergeMovesJob(brandMergeMovesPurge),
        releaseArchivedBrandProductsJob(archivedBrandRelease),
      ],
    ),
    // Brands v2 phase 4: the result mail of a seller's brand proposal.
    registerSubscriptionsFrom('catalog', [SendBrandProposalMail], (mail: SendBrandProposalMail) =>
      brandProposalMailSubscriptions(mail),
    ),
    // Seller category proposals: SEL-26 switched off cancels the pending ones (categories C9a).
    registerSubscriptionsFrom(
      'catalog',
      [CancelPendingProposals],
      (cancel: CancelPendingProposals) => sellerCategoryProposalSubscriptions(cancel),
    ),
    // Diet and allergen DA2: a published revision's food facts meet the Diet review queue.
    registerSubscriptionsFrom(
      'catalog',
      [DietReviewIntake, FoodVerificationIntake],
      (intake: DietReviewIntake, verification: FoodVerificationIntake) =>
        dietReviewSubscriptions(intake, verification),
    ),
    // Certification events consumed (design 5.5, 9.5; slice 12).
    registerSubscriptionsFrom(
      'catalog',
      [ReevaluateFromCertification, WarnOfferOwnersOfExpiry, ReportRetiredCategories],
      (
        reevaluate: ReevaluateFromCertification,
        warn: WarnOfferOwnersOfExpiry,
        report: ReportRetiredCategories,
      ) => [
        ...certificationSubscriptions(reevaluate),
        ...certificateExpiryNoticeSubscriptions(warn),
        ...categoryRetirementSubscriptions(report),
      ],
    ),
    // Names of who made a revision (revision history): identity's change-actors rule.
    {
      provide: CHANGE_ACTOR_SOURCE,
      inject: [IDENTITY_FACADE],
      useFactory: changeActorSourceOf,
    },
    // Certification request C-6 (slice 15): the Owners of Offers whose badge rests on an
    // expiring manufacturer certificate are warned through identity's contact point.
    {
      provide: OFFER_OWNER_CONTACT,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade): OfferOwnerContact =>
        new IdentityOfferOwnerContact(identity),
    },
    {
      provide: OFFER_OWNER_MAIL_SETTINGS,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry): OfferOwnerMailSettings =>
        new ConfigOfferOwnerMailSettings(markets),
    },
    {
      provide: MISSING_DETAILS_MAIL_SETTINGS,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry): MissingDetailsMailSettings =>
        new ConfigMissingDetailsMailSettings(markets),
    },
    // "Email sellers" of the Missing details report (attributes package A4-4): the admin request
    // writes one row per seller and product; the job sends one mail per seller.
    useCaseProvider(MissingDetailsEmailSellers, {
      unitOfWork: true,
      detailsGapReader: true,
      attributes: true,
      attributeAdminReader: true,
      familyResolver: true,
      policy: true,
      sellerNames: true,
      emailStore: true,
      missingDetailsMailSettings: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendMissingDetailsEmails, {
      unitOfWork: true,
      emailStore: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      missingDetailsMailSettings: true,
      clock: true,
    }),
    // Hassan M1, Mojtaba N2: the handler writes one notice per Owner; the job sends each.
    useCaseProvider(WarnOfferOwnersOfExpiry, {
      unitOfWork: true,
      tagSelection: true,
      notices: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(SendOfferOwnerNotices, {
      unitOfWork: true,
      notices: true,
      ownerContacts: true,
      mailTransport: true,
      mailTexts: true,
      mailSettings: true,
      clock: true,
    }),
    useCaseProvider(OfferSellUnitsQuery, { unitOfWork: true, reader: true }),
    useCaseProvider(OfferSellUnitsSystemQuery, { unitOfWork: true, reader: true }),
    useCaseProvider(OnSaleSpansQuery, { unitOfWork: true, onSaleSpansReader: true }),
    useCaseProvider(OnSaleSpansSystemQuery, { unitOfWork: true, onSaleSpansReader: true }),
    useCaseProvider(OfferNamesSystemQuery, { unitOfWork: true, namesReader: true }),
    useCaseProvider(SellUnitLabelsQuery, { unitOfWork: true, labelsReader: true }),
    useCaseProvider(OfferTaxCategoriesQuery, { unitOfWork: true, taxCategoriesReader: true }),
    useCaseProvider(OfferShippingSafetyQuery, { unitOfWork: true, shippingSafetyReader: true }),
    useCaseProvider(OfferPrimaryCategoriesQuery, {
      unitOfWork: true,
      primaryCategoriesReader: true,
    }),
    useCaseProvider(OfferCategoryPathsQuery, {
      unitOfWork: true,
      primaryCategoriesReader: true,
      categoryPaths: true,
    }),
    useCaseProvider(CommissionOffersQuery, {
      unitOfWork: true,
      commissionOffersReader: true,
      categoryPaths: true,
    }),
    useCaseProvider(CommissionCategoriesQuery, {
      unitOfWork: true,
      treeReader: true,
      policy: true,
    }),
    useCaseProvider(PendingProductRevisionsQuery, {
      unitOfWork: true,
      pendingRevisionsReader: true,
    }),
    useCaseProvider(SellerProductOwnersQuery, {
      unitOfWork: true,
      productOwnersReader: true,
    }),
    useCaseProvider(SellersFirstOnSaleQuery, {
      unitOfWork: true,
      sellersWithProductsReader: true,
    }),
    useCaseProvider(SellersWithProductsQuery, {
      unitOfWork: true,
      sellersWithProductsReader: true,
    }),
    useCaseProvider(ProductGroupsQuery, { unitOfWork: true, productGroupsReader: true }),
    useCaseProvider(ProductGroupsSystemQuery, { unitOfWork: true, productGroupsReader: true }),
    useCaseProvider(ProductsForLinkingQuery, {
      unitOfWork: true,
      productLinkingReader: true,
    }),
    useCaseProvider(PublishedProductCardsQuery, {
      unitOfWork: true,
      productCardsReader: true,
      policy: true,
    }),
    useCaseProvider(CategoryTreeQuery, { unitOfWork: true, treeReader: true, policy: true }),
    useCaseProvider(CategoryTreeSystemQuery, { unitOfWork: true, treeReader: true, policy: true }),
    useCaseProvider(PublicFoodVocabularyQuery, {
      unitOfWork: true,
      foodVocabulary: true,
      policy: true,
    }),
    useCaseProvider(PublicCategoryTreeQuery, {
      unitOfWork: true,
      treeReader: true,
      publicCategories: true,
      policy: true,
    }),
    useCaseProvider(PublicCategoryTreeSystemQuery, {
      unitOfWork: true,
      treeReader: true,
      publicCategories: true,
      policy: true,
    }),
    useCaseProvider(CategorySlugResolveQuery, {
      unitOfWork: true,
      treeReader: true,
      publicCategories: true,
      policy: true,
    }),
    useCaseProvider(OfferListingsQuery, {
      unitOfWork: true,
      listingsReader: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(OfferListingsSystemQuery, {
      unitOfWork: true,
      listingsReader: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(DietFactsQuery, {
      unitOfWork: true,
      dietFactsReader: true,
      dietSampler: true,
      handledAllergens: true,
      foodThresholds: true,
    }),
    useCaseProvider(DietFactsSystemQuery, {
      unitOfWork: true,
      dietFactsReader: true,
      dietSampler: true,
      handledAllergens: true,
      foodThresholds: true,
    }),
    // DA2 part 4: a buyer's report of a mistake in food facts.
    useCaseProvider(ReportDietMistake, {
      unitOfWork: true,
      dietReviews: true,
      dietReports: true,
      dietSources: true,
      dietSampler: true,
      foodBuyerDisplay: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(PublicFoodFactsQuery, {
      unitOfWork: true,
      dietFactsReader: true,
      dietSampler: true,
      handledAllergens: true,
      foodThresholds: true,
      foodBuyerDisplay: true,
    }),
    useCaseProvider(OfferBadgesQuery, {
      unitOfWork: true,
      offers: true,
      claims: true,
      evaluator: true,
      policy: true,
    }),
    useCaseProvider(PublishedProductQuery, {
      unitOfWork: true,
      publishedProductReader: true,
      policy: true,
    }),
    useCaseProvider(PublishedProductImagesQuery, {
      unitOfWork: true,
      publishedImagesReader: true,
    }),
    useCaseProvider(PublishedImageRead, {
      unitOfWork: true,
      publishedImagesReader: true,
      objectStore: true,
    }),
    {
      provide: CATALOG_FACADE,
      inject: [
        OfferSellUnitsQuery,
        OfferSellUnitsSystemQuery,
        OnSaleSpansQuery,
        OnSaleSpansSystemQuery,
        OfferNamesSystemQuery,
        SellUnitLabelsQuery,
        OfferTaxCategoriesQuery,
        OfferShippingSafetyQuery,
        OfferPrimaryCategoriesQuery,
        OfferListingsQuery,
        OfferListingsSystemQuery,
        OfferBadgesQuery,
        DietFactsQuery,
        DietFactsSystemQuery,
        PublishedProductQuery,
        BrandProductIdsQuery,
        ShowcaseBrandsQuery,
        ShowcaseBrandsSystemQuery,
        PickedProductsQuery,
        PickedProductsSystemQuery,
        PublishedProductImagesQuery,
        PendingProductRevisionsQuery,
        SellerProductOwnersQuery,
        SellersWithProductsQuery,
        SellersFirstOnSaleQuery,
        ProductsForLinkingQuery,
        ProductGroupsQuery,
        ProductGroupsSystemQuery,
        PublishedProductCardsQuery,
        OfferPostReviewRefer,
      ],
      useFactory: (
        offerSellUnits: OfferSellUnitsQuery,
        offerSellUnitsSystem: OfferSellUnitsSystemQuery,
        onSaleSpans: OnSaleSpansQuery,
        onSaleSpansSystem: OnSaleSpansSystemQuery,
        offerNamesSystem: OfferNamesSystemQuery,
        sellUnitLabels: SellUnitLabelsQuery,
        offerTaxCategories: OfferTaxCategoriesQuery,
        offerShippingSafety: OfferShippingSafetyQuery,
        offerPrimaryCategories: OfferPrimaryCategoriesQuery,
        offerListings: OfferListingsQuery,
        offerListingsSystem: OfferListingsSystemQuery,
        offerBadges: OfferBadgesQuery,
        dietFacts: DietFactsQuery,
        dietFactsSystem: DietFactsSystemQuery,
        publishedProduct: PublishedProductQuery,
        brandProductIds: BrandProductIdsQuery,
        showcaseBrands: ShowcaseBrandsQuery,
        showcaseBrandsSystem: ShowcaseBrandsSystemQuery,
        pickedProducts: PickedProductsQuery,
        pickedProductsSystem: PickedProductsSystemQuery,
        publishedProductImages: PublishedProductImagesQuery,
        pendingProductRevisions: PendingProductRevisionsQuery,
        sellerProductOwners: SellerProductOwnersQuery,
        sellersWithProducts: SellersWithProductsQuery,
        sellersFirstOnSale: SellersFirstOnSaleQuery,
        productsForLinking: ProductsForLinkingQuery,
        productGroups: ProductGroupsQuery,
        productGroupsSystem: ProductGroupsSystemQuery,
        publishedProductCards: PublishedProductCardsQuery,
        offerPostReviewRefer: OfferPostReviewRefer,
      ) =>
        new CatalogFacadeImplementation({
          offerSellUnits,
          offerSellUnitsSystem,
          onSaleSpans,
          onSaleSpansSystem,
          offerNamesSystem,
          sellUnitLabels,
          offerTaxCategories,
          offerShippingSafety,
          offerPrimaryCategories,
          offerListings,
          offerListingsSystem,
          offerBadges,
          dietFacts,
          dietFactsSystem,
          publishedProduct,
          brandProductIds,
          showcaseBrands,
          showcaseBrandsSystem,
          pickedProducts,
          pickedProductsSystem,
          publishedProductImages,
          pendingProductRevisions,
          sellerProductOwners,
          sellersWithProducts,
          sellersFirstOnSale,
          productsForLinking,
          productGroups,
          productGroupsSystem,
          publishedProductCards,
          offerPostReviewRefer,
        }),
    },
    useCaseProvider(OfferSearchFactsQuery, { unitOfWork: true, searchReader: true }),
    useCaseProvider(PublishedOfferIdsQuery, { unitOfWork: true, searchReader: true }),
    useCaseProvider(CategoryKeywordsQuery, {
      unitOfWork: true,
      publicCategories: true,
      policy: true,
    }),
    useCaseProvider(SearchIndexStampQuery, { unitOfWork: true, searchReader: true }),
    {
      provide: CATALOG_INDEX_FACADE,
      inject: [
        OfferSearchFactsQuery,
        PublishedOfferIdsQuery,
        SearchIndexStampQuery,
        CategoryTreeQuery,
        CategoryTreeSystemQuery,
        PublicCategoryTreeQuery,
        PublicCategoryTreeSystemQuery,
        CategoryKeywordsQuery,
      ],
      useFactory: (
        facts: OfferSearchFactsQuery,
        published: PublishedOfferIdsQuery,
        stamp: SearchIndexStampQuery,
        tree: CategoryTreeQuery,
        treeSystem: CategoryTreeSystemQuery,
        publicTree: PublicCategoryTreeQuery,
        publicTreeSystem: PublicCategoryTreeSystemQuery,
        keywords: CategoryKeywordsQuery,
      ) =>
        new CatalogIndexFacadeImplementation(facts, published, stamp, {
          tree,
          treeSystem,
          publicTree,
          publicTreeSystem,
          keywords,
        }),
    },
    useCaseProvider(SearchFiltersQuery, {
      unitOfWork: true,
      treeReader: true,
      linkStore: true,
      filterReader: true,
      policy: true,
    }),
    {
      provide: CATALOG_FILTERS_FACADE,
      inject: [SearchFiltersQuery, PublicFoodVocabularyQuery],
      useFactory: (query: SearchFiltersQuery, vocabulary: PublicFoodVocabularyQuery) =>
        new CatalogFiltersFacadeImplementation(query, vocabulary),
    },
    {
      provide: CATALOG_ASSISTANT_FACADE,
      inject: [CategoryTreeQuery],
      useFactory: (tree: CategoryTreeQuery) => new CatalogAssistantFacadeImplementation(tree),
    },
    {
      provide: CATALOG_COMMISSION_FACADE,
      inject: [OfferCategoryPathsQuery, CommissionCategoriesQuery, CommissionOffersQuery],
      useFactory: (
        paths: OfferCategoryPathsQuery,
        categories: CommissionCategoriesQuery,
        offers: CommissionOffersQuery,
      ) => new CatalogCommissionFacadeImplementation(paths, categories, offers),
    },
    {
      provide: CATALOG_SELLER_ASSISTANT_FACADE,
      inject: [OwnOffersList, OwnOfferRead, OwnPlatformProductSearch, IMPORT_FILE_PARSERS],
      useFactory: (
        list: OwnOffersList,
        read: OwnOfferRead,
        search: OwnPlatformProductSearch,
        parsers: ImportFileParsers,
      ) => new CatalogSellerAssistantFacadeImplementation(list, read, search, parsers),
    },
  ],
  exports: [
    CATALOG_PRIVACY_FACADE,
    CATALOG_SELLER_DRAFTS_FACADE,
    CATALOG_WORK_QUEUE_FACADE,
    CATALOG_FACADE,
    CATALOG_INDEX_FACADE,
    CATALOG_ASSISTANT_FACADE,
    CATALOG_COMMISSION_FACADE,
    CATALOG_SELLER_ASSISTANT_FACADE,
    CATALOG_FILTERS_FACADE,
    CATALOG_ACTIVITIES_FACADE,
    CATALOG_SELLER_OFFERS_FACADE,
    CATALOG_CULTURES_FACADE,
    CATALOG_FIXED_LISTS,
    BRAND_CONTENT_USES,
  ],
})
export class CatalogModule {}
