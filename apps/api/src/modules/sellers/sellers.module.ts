import type { Clock } from '@mondapac/shared-kernel';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CountSellerApplications } from './application/use-cases/count-seller-applications.use-case';
import { CountUnhealthySellers } from './application/use-cases/count-unhealthy-sellers.use-case';
import {
  SELLERS_WORK_QUEUE_COUNT_READER,
  type SellersWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { SellersWorkQueueFacadeImplementation } from './presentation/sellers-work-queue.facade';
import { SELLERS_WORK_QUEUE_FACADE } from './contracts/sellers-work-queue.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  AUTHORISATION_CHECK,
  type AuthorisationCheck,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { ContentFilter } from '../../platform/content-filter/content-filter';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { AUDIT_TRAIL_READER } from '../../platform/audit/audit-trail-reader';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { registerAuditTargetNamer } from '../../platform/audit/audit-target-names';
import { sellerAuditNamer } from './infrastructure/seller-audit-namer';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { CHANGE_TRAIL } from '../../platform/audit/change-trail';
import { changeTrailProvider, IdentityModule } from '../identity';
import {
  MINIMUM_ORDER_LIMIT_ADMIN,
  type MinimumOrderLimitDependencies,
} from './application/ports/minimum-order-limit-admin';
import { CancelMinimumOrderLimit } from './application/use-cases/cancel-minimum-order-limit.use-case';
import { ChangeMinimumOrderLimit } from './application/use-cases/change-minimum-order-limit.use-case';
import { ViewMinimumOrderLimitHistory } from './application/use-cases/view-minimum-order-limit-history.use-case';
import { ViewMinimumOrderLimits } from './application/use-cases/view-minimum-order-limits.use-case';
import { MinimumOrderLimitsController } from './presentation/minimum-order-limits.controller';
import { LegalModule, SELLER_ACCEPTANCE_FACADE } from '../legal';
import { ListsModule, registerLists, SELLER_LIST_ERASER } from '../lists';
import { SELLERS_LISTS } from './application/saved-filters/list-definitions';
import { BUSINESS_FILE_REVISION_REPOSITORY } from './application/ports/business-file-revision.repository';
import { REVIEWER_NOTIFIER } from './application/ports/reviewer-notifier';
import {
  SELLER_MAIL_POLICY,
  SELLER_OWNER_CONTACT,
} from './application/ports/ai-access-notice.ports';
import { CountActivityChangeRequests } from './application/use-cases/count-activity-change-requests.use-case';
import { SendActivityRequestResultMail } from './application/use-cases/send-activity-request-result-mail.use-case';
import { activityRequestMailSubscriptions } from './presentation/subscribers/activity-request-mail.subscriptions';
import { SendApplicationReceiptMail } from './application/use-cases/send-application-receipt-mail.use-case';
import { applicationReceiptMailSubscriptions } from './presentation/subscribers/application-receipt-mail.subscriptions';
import { SendAiAccessNotice } from './application/use-cases/send-ai-access-notice.use-case';
import { aiAccessNoticeSubscriptions } from './presentation/subscribers/ai-access-notice.subscriptions';
import { MAIL_TRANSPORT } from '../../platform/mail/mail-transport';
import { MAIL_TEXTS } from '../../platform/mail/texts/mail-texts-in-force';
import { REGISTER_NAME_HASHER } from './application/ports/register-name-hasher';
import { REVISION_CONTENT_SEALER } from './application/ports/revision-content-sealer';
import { SELLER_HEALTH_POLICY } from './application/ports/seller-health-policy';
import { SELLER_HEALTH_REQUEST_STORE } from './application/ports/seller-health-request.store';
import { SELLER_HEALTH_ROSTER } from './application/ports/seller-health-roster';
import { SELLER_HEALTH_SIGNALS } from './application/ports/seller-health-signals';
import { SELLER_HEALTH_STORE } from './application/ports/seller-health.store';
import { SellerHealthQueueRead } from './application/use-cases/seller-health-queue.use-case';
import { SellerHealthQueueExport } from './application/use-cases/seller-health-queue-export.use-case';
import { SellerHealthQueueQuery } from './application/use-cases/seller-health-queue-query.use-case';
import type { HealthQueueListDependencies } from './application/health-queue-list-flow';
import { ExceljsSheetWriter } from '../../platform/list-export';
import { SellerHealthRead } from './application/use-cases/seller-health-read.use-case';
import { OwnSellerHealthController } from './presentation/own-seller-health.controller';
import { SellerHealthController } from './presentation/seller-health.controller';
import { PurgeSellerHealth } from './application/use-cases/purge-seller-health.use-case';
import { ReadOwnSellerHealth } from './application/use-cases/read-own-seller-health.use-case';
import { RefreshOwnSellerHealth } from './application/use-cases/refresh-own-seller-health.use-case';
import { RequestSellerHealthRecalculation } from './application/use-cases/request-seller-health-recalculation.use-case';
import { RunSellerHealthRequests } from './application/use-cases/run-seller-health-requests.use-case';
import { RunSellerHealth } from './application/use-cases/run-seller-health.use-case';
import { purgeSellerHealthJob } from './presentation/jobs/purge-seller-health.job';
import { sellerHealthRequestsJob } from './presentation/jobs/seller-health-requests.job';
import { sellerHealthJob } from './presentation/jobs/seller-health.job';
import { DRAFTING_SWITCH } from './application/ports/drafting-switch';
import { SELLER_APPROVED_SPANS_SOURCE } from './application/ports/seller-approved-spans';
import { SELLER_ACCESS_READER } from './application/ports/seller-access-reader';
import {
  SELLER_ACCESS_STATE_SOURCE,
  SELLER_ACCOUNT_DIRECTORY,
} from './application/ports/seller-account-directory';
import { TEAM_MEMBER_LABEL_SOURCE } from './application/ports/team-member-labels';
import { BUSINESS_IDENTIFIER_SCHEMES } from './application/ports/business-identifier-scheme';
import { BUSINESS_REGISTER_LOOKUPS } from './application/ports/business-register-lookup';
import { IDENTIFIER_INDEX } from './application/ports/identifier-index';
import { LOCATION_TIMEZONE_RESOLVER } from './application/ports/location-timezone-resolver';
import { RATE_COUNTER_KEYS } from './application/ports/rate-counter-keys';
import { RATE_COUNTER_REPOSITORY } from './application/ports/rate-counter.repository';
import { REGISTER_CHECK_REPOSITORY } from './application/ports/register-check.repository';
import { REGISTER_LOOKUP_POLICY } from './application/ports/register-lookup-policy';
import { REGISTERED_SELLER_SOURCE } from './application/ports/registered-seller-source';
import { SELLER_FILE_CIPHER } from './application/ports/seller-file-cipher';
import { SELLER_LIST_REPOSITORY } from './application/ports/seller-list.repository';
import {
  AREA_NAME_SOURCE,
  SERVICE_AREA_NAMES_REPOSITORY,
} from './application/ports/service-area-names.repository';
import { SELLER_FILE_REPOSITORY } from './application/ports/seller-file.repository';
import {
  ADDRESS_FORMATS,
  ONBOARDING_AREAS,
  SERVICE_AREAS,
  type ServiceAreas,
  TIMEZONE_RESOLVER,
} from './application/ports/seller-market-formats';
import { SELLER_MARKET_POLICY } from './application/ports/seller-market-policy';
import { SHOP_SLUG_REPOSITORY } from './application/ports/shop-slug.repository';
import { TAX_PROFILE_REPOSITORY } from './application/ports/tax-profile.repository';
import {
  BUYING_GATE_POLICY,
  BUYING_GATE_READER,
  BUYING_GATE_STATES,
  UNREGISTERED_SELLERS_TOPIC,
  type BuyingGatePolicy,
  type UnregisteredSellersTopic,
} from './application/ports/buying-gate';
import { SELLER_PLACED_ORDERS } from './application/ports/seller-placed-orders';
import {
  TAX_EVIDENCE_INTAKE,
  TAX_EVIDENCE_POLICY,
  TAX_EVIDENCE_REPOSITORY,
  TAX_EVIDENCE_VAULT,
} from './application/ports/tax-evidence';
import {
  TAX_REASON_CIPHER,
  TAX_REGISTRATION_STORE,
} from './application/ports/tax-registration.store';
import { PurgeTaxEvidence } from './application/use-cases/purge-tax-evidence.use-case';
import { TaxEvidenceDownload } from './application/use-cases/tax-evidence-download.use-case';
import { TaxEvidenceRemove } from './application/use-cases/tax-evidence-remove.use-case';
import { TaxEvidenceUpload } from './application/use-cases/tax-evidence-upload.use-case';
import { TaxRegistrationApply } from './application/use-cases/tax-registration-apply.use-case';
import { TaxRegistrationCheck } from './application/use-cases/tax-registration-check.use-case';
import { TaxRegistrationDraftPrepare } from './application/use-cases/tax-registration-draft.use-case';
import type { TaxProfileRepository } from './application/ports/tax-profile.repository';
import type { BusinessFileRevisionRepository } from './application/ports/business-file-revision.repository';
import type {
  TaxReasonCipher,
  TaxRegistrationStore,
} from './application/ports/tax-registration.store';
import type { TaxEvidenceRepository } from './application/ports/tax-evidence';
import type { RegisterCheckRepository } from './application/ports/register-check.repository';
import type { RegisterLookupPolicy } from './application/ports/register-lookup-policy';
import { TaxRegistrationRead } from './application/use-cases/tax-registration-read.use-case';
import { purgeTaxEvidenceJob } from './presentation/jobs/purge-tax-evidence.job';
import { OwnTaxRegistrationRead } from './application/use-cases/own-tax-registration-read.use-case';
import { OwnTaxReportCreate } from './application/use-cases/own-tax-report-create.use-case';
import { OwnTaxReportWithdraw } from './application/use-cases/own-tax-report-withdraw.use-case';
import { TaxReportTurnDown } from './application/use-cases/tax-report-turn-down.use-case';
import { OwnTaxRegistrationController } from './presentation/own-tax-registration.controller';
import { OwnBuyingStatus } from './application/use-cases/own-buying-status.use-case';
import { CountTaxChecks } from './application/use-cases/count-tax-checks.use-case';
import { RecheckRegisters } from './application/use-cases/recheck-registers.use-case';
import { SendTaxDifferenceMail } from './application/use-cases/send-tax-difference-mail.use-case';
import { TaxCheckViewProbe } from './application/use-cases/tax-check-view-probe.use-case';
import { TAX_CHECK_READER } from './application/ports/tax-check.reader';
import { recheckRegistersJob } from './presentation/jobs/recheck-registers.job';
import { taxDifferenceMailSubscriptions } from './presentation/subscribers/tax-difference-mail.subscriptions';
import { SweepBuyingGate } from './application/use-cases/sweep-buying-gate.use-case';
import { OwnBuyingStatusController } from './presentation/own-buying-status.controller';
import { AcceptOwnTerms } from './application/use-cases/accept-own-terms.use-case';
import { AskSellerTerms } from './application/use-cases/ask-seller-terms.use-case';
import { OwnTermsRequest } from './application/use-cases/own-terms-request.use-case';
import { SellerTermsRead } from './application/use-cases/seller-terms-read.use-case';
import { SendTermsMail } from './application/use-cases/send-terms-mail.use-case';
import {
  TERMS_ACCEPTANCE_POLICY,
  TERMS_REQUEST_REPOSITORY,
} from './application/ports/terms-requests';
import { FollowPayoutAccounts } from './application/use-cases/follow-payout-accounts.use-case';
import { OwnPayoutAccountCase } from './application/use-cases/own-payout-account-case.use-case';
import { PayoutAccountReviewOpen } from './application/use-cases/payout-account-review-open.use-case';
import { PayoutAccountCaseRead } from './application/use-cases/payout-account-case-read.use-case';
import { SendPayoutAccountMail } from './application/use-cases/send-payout-account-mail.use-case';
import {
  PAYOUT_ACCOUNT_CASE_REPOSITORY,
  PAYOUT_ACCOUNT_FACTS,
  PAYOUT_ACCOUNT_POLICY,
} from './application/ports/payout-account-cases';
import { followPayoutAccountsJob } from './presentation/jobs/follow-payout-accounts.job';
import { payoutAccountMailSubscriptions } from './presentation/subscribers/payout-account-mail.subscriptions';
import {
  OwnPayoutAccountCaseController,
  PayoutAccountCaseController,
} from './presentation/payout-account-case.controller';
import { askSellerTermsJob } from './presentation/jobs/ask-seller-terms.job';
import { termsMailSubscriptions } from './presentation/subscribers/terms-mail.subscriptions';
import {
  OwnTermsRequestController,
  SellerTermsController,
} from './presentation/terms-request.controller';
import { sweepBuyingGateJob } from './presentation/jobs/sweep-buying-gate.job';
import { TaxReadinessRead } from './application/use-cases/tax-readiness.use-case';
import {
  SellerTaxReadinessController,
  SellerTaxRegistrationController,
} from './presentation/tax-registration.controller';
import { APPROVED_SELLERS_PAGE_READER } from './application/ports/approved-sellers.reader';
import { SETUP_PROGRESS_READER } from './application/ports/setup-progress.reader';
import { APPROVED_NUMBER_CHECK_READER } from './application/ports/approved-number-check.reader';
import { TAX_REGISTRATION_READER } from './application/ports/tax-registration.reader';
import { ADMIN_FLAG_REPOSITORY } from './application/ports/admin-flag.repository';
import { BUSINESS_MATCH_READER } from './application/ports/business-match.reader';
import { SELLING_FACTS_REPOSITORY } from './application/ports/selling-facts.repository';
import { MINIMUM_ORDER_POLICY } from './application/ports/minimum-order-policy';
import { STORE_PROFILE_REPOSITORY } from './application/ports/store-profile.repository';
import { IDENTIFIER_CLAIM_REPOSITORY } from './application/ports/identifier-claim.repository';
import { CHANGE_NOTE_CIPHER } from './application/ports/change-note-cipher';
import { CHANGES_REQUEST_REPOSITORY } from './application/ports/changes-request.repository';
import { SendChangesRequestedMail } from './application/use-cases/send-changes-requested-mail.use-case';
import { changesRequestedMailSubscriptions } from './presentation/subscribers/changes-requested-mail.subscriptions';
import { REVIEW_CHECK_REPOSITORY } from './application/ports/review-check.repository';
import { SELLER_ACCESS_DECIDER } from './application/ports/seller-access-decider';
import { CloseDecision } from './application/use-cases/close-decision.use-case';
import { ReconcileDecisions } from './application/use-cases/reconcile-decisions.use-case';
import { ReviewApprove } from './application/use-cases/review-approve.use-case';
import { ReviewReject } from './application/use-cases/review-reject.use-case';
import { ReviewRequestChanges } from './application/use-cases/review-request-changes.use-case';
import { ReviewRecordManualCheck } from './application/use-cases/review-record-manual-check.use-case';
import { ReviewChecklistRead } from './application/use-cases/review-checklist-read.use-case';
import { AfterSubmission } from './application/use-cases/after-submission.use-case';
import { MyFileSubmit } from './application/use-cases/my-file-submit.use-case';
import { MyFileWithdraw } from './application/use-cases/my-file-withdraw.use-case';
import { ApprovedSellerZonesSystem } from './application/use-cases/approved-seller-zones-system.use-case';
import { ApprovedSellerZones } from './application/use-cases/approved-seller-zones.use-case';
import { BackfillSellerFiles } from './application/use-cases/backfill-seller-files.use-case';
import { CreateSellerFile } from './application/use-cases/create-seller-file.use-case';
import { FormDescriptorsRead } from './application/use-cases/form-descriptors-read.use-case';
import { MyFileCheckSlug } from './application/use-cases/my-file-check-slug.use-case';
import { MyFileDocumentsRead } from './application/use-cases/my-file-documents-read.use-case';
import { MyFileRead } from './application/use-cases/my-file-read.use-case';
import { MyFileSaveAddress } from './application/use-cases/my-file-save-address.use-case';
import { MyFileConfirmRegisterName } from './application/use-cases/my-file-confirm-register-name.use-case';
import { MyFileSaveIdentifier } from './application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from './application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from './application/use-cases/my-file-save-tax-registration.use-case';
import { MyFileValidateIdentifier } from './application/use-cases/my-file-validate-identifier.use-case';
import { MyFileActivitiesRead } from './application/use-cases/my-file-activities-read.use-case';
import { MyFileActivitiesSave } from './application/use-cases/my-file-activities-save.use-case';
import { MyFileSaveGeneral } from './application/use-cases/my-file-save-general.use-case';
import { CarrierPickupRead } from './application/use-cases/carrier-pickup.use-case';
import { InvoiceIdentityRead } from './application/use-cases/invoice-identity.use-case';
import { BuyerPickupAddressRead } from './application/use-cases/buyer-pickup-address.use-case';
import { RebookCarrierPickupRead } from './application/use-cases/rebook-carrier-pickup.use-case';
import { OperatingZones } from './application/use-cases/operating-zones.use-case';
import { PickupPostcodes } from './application/use-cases/pickup-postcodes.use-case';
import { PickupPostcodesSystem } from './application/use-cases/pickup-postcodes-system.use-case';
import { OperatingZonesSystem } from './application/use-cases/operating-zones-system.use-case';
import { ReviewerBusinessDetailsRead } from './application/use-cases/reviewer-business-details.use-case';
import { ReviewRead } from './application/use-cases/review-read.use-case';
import { DraftProgressRead } from './application/use-cases/draft-progress-read.use-case';
import { ReviewRegisterCheckRead } from './application/use-cases/review-register-check-read.use-case';
import { TAX_CONTROLS } from './application/ports/tax-controls';
import { ReviewRemoveRegisterName } from './application/use-cases/review-remove-register-name.use-case';
import { ReviewRegisterRelookup } from './application/use-cases/review-register-relookup.use-case';
import { PurgeExpired } from './application/use-cases/purge-expired.use-case';
import { SweepOrphanStoreImageFiles } from './application/use-cases/sweep-orphan-store-image-files.use-case';
import { SellerList } from './application/use-cases/list.use-case';
import {
  OWN_COMMISSION_RATES,
  type OwnCommissionRates,
} from './application/ports/own-commission-rates';
import type { SellerSuperListDependencies } from './application/seller-super-list-flow';
import { SellerListExport } from './application/use-cases/seller-list-export.use-case';
import { SellerListQuery } from './application/use-cases/seller-list-query.use-case';
import { SellerStatusViewProbe } from './application/use-cases/seller-status-view-probe.use-case';
import { ServiceAreaNamesEdit } from './application/use-cases/service-area-names-edit.use-case';
import {
  AREA_NAME_LANGUAGES,
  type AreaNameLanguages,
} from './application/ports/area-name-languages';
import { LANGUAGES_FACADE, LanguagesModule, type LanguagesFacade } from '../languages';
import {
  ServiceAreaNamesList,
  type ServiceAreaNamesListDependencies,
} from './application/use-cases/service-area-names-list.use-case';
import { ServiceAreaEditProbe } from './application/use-cases/service-area-edit-probe.use-case';
import { SellerSummariesSystem } from './application/use-cases/seller-summaries-system.use-case';
import { ListApprovedStoreNames } from './application/use-cases/list-approved-store-names.use-case';
import { SearchStoreNames } from './application/use-cases/search-store-names.use-case';
import { SELLER_MAP_READER } from './application/ports/seller-map.reader';
import { OpenSellerMapPostcode } from './application/use-cases/open-seller-map-postcode.use-case';
import { BusinessDetailsViewProbe } from './application/use-cases/business-details-view-probe.use-case';
import { MapSellerExport } from './application/use-cases/map-seller-export.use-case';
import {
  MapSellerList,
  type MapSellerListDependencies,
} from './application/use-cases/map-seller-list.use-case';
import { SellerMapSellers } from './application/use-cases/seller-map-sellers.use-case';
import { AdminSellerNames } from './application/use-cases/admin-seller-names.use-case';
import {
  ADMIN_STORE_NAMES_READER,
  type AdminStoreNamesReader,
} from './application/ports/admin-store-names.reader';
import { SellerSummaries } from './application/use-cases/seller-summaries.use-case';
import { ActiveSinceSystem } from './application/use-cases/active-since-system.use-case';
import { HandledAllergens } from './application/use-cases/handled-allergens.use-case';
import { HandledAllergensSystem } from './application/use-cases/handled-allergens-system.use-case';
import { StoreSettingsSaveHandledAllergens } from './application/use-cases/store-settings-save-handled-allergens.use-case';
import { ActiveSince } from './application/use-cases/active-since.use-case';
import { BlogAccessSystem } from './application/use-cases/blog-access-system.use-case';
import { BlogAccess } from './application/use-cases/blog-access.use-case';
import { BlogAccessSetUseCase } from './application/use-cases/blog-access-set.use-case';
import { ViewBlogAccessUseCase } from './application/use-cases/view-blog-access.use-case';
import { ViewStoreHoursUseCase } from './application/use-cases/view-store-hours.use-case';
import { AdminStoreHoursController } from './presentation/admin-store-hours.controller';
import { BlogAccessController } from './presentation/blog-access.controller';
import { BLOG_ACCESS_REPOSITORY } from './application/ports/blog-access.repository';
import { AI_ACCESS_SETTING_REPOSITORY } from './application/ports/ai-access-setting.repository';
import { AiAccessSystem } from './application/use-cases/ai-access-system.use-case';
import { AiAccess } from './application/use-cases/ai-access.use-case';
import { ChangeAiAccessUseCase } from './application/use-cases/change-ai-access.use-case';
import { ViewAiAccessUseCase } from './application/use-cases/view-ai-access.use-case';
import { AiAccessSettingController } from './presentation/ai-access-setting.controller';
import { OFFER_REVIEW_FLAGS_REPOSITORY } from './application/ports/offer-review-flags.repository';
import { ChangeOfferReviewFullReviewUseCase } from './application/use-cases/change-offer-review-full-review.use-case';
import { ChangeOfferReviewStopUseCase } from './application/use-cases/change-offer-review-stop.use-case';
import { ChangeOfferReviewTrustUseCase } from './application/use-cases/change-offer-review-trust.use-case';
import { OfferReviewFlagsSystem } from './application/use-cases/offer-review-flags-system.use-case';
import { OfferReviewStoppedSellers } from './application/use-cases/offer-review-stopped-sellers.use-case';
import { OfferReviewFlags } from './application/use-cases/offer-review-flags.use-case';
import { ViewOfferReviewFlagsUseCase } from './application/use-cases/view-offer-review-flags.use-case';
import { SellerOfferReviewFlagsController } from './presentation/offer-review-flags.controller';
import { SettingsModule } from '../settings';
import { MARKET_HOURS_SOURCE } from './application/ports/market-hours';
import { REVIEW_ANSWER_POLICY } from './application/ports/review-answer-policy';
import { STORE_HOURS_LIMITS_POLICY } from './application/ports/store-hours-limits-policy';
import { STORE_HOURS_REPOSITORY } from './application/ports/store-hours.repository';
import { StoreHoursRead } from './application/use-cases/store-hours-read.use-case';
import { StoreHoursSave } from './application/use-cases/store-hours-save.use-case';
import { StoreBreaks } from './application/use-cases/store-breaks.use-case';
import { SellingSpansSystem } from './application/use-cases/selling-spans-system.use-case';
import { SellingSpans } from './application/use-cases/selling-spans.use-case';
import { StoreSchedulesSystem } from './application/use-cases/store-schedules-system.use-case';
import { StoreOpeningsRead } from './application/use-cases/store-openings.use-case';
import { StoreSchedules } from './application/use-cases/store-schedules.use-case';
import { LATER_ORDER_METHODS } from './application/ports/later-order-methods';
import { STORE_OPEN_ORDERS } from './application/ports/store-open-orders';
import { StoreClosingPreview } from './application/use-cases/store-closing-preview.use-case';
import { StoreClosingSave } from './application/use-cases/store-closing-save.use-case';
import { StoreStatusEnd } from './application/use-cases/store-status-end.use-case';
import { StoreStatusRead } from './application/use-cases/store-status-read.use-case';
import { StoreStatusSetShort } from './application/use-cases/store-status-set.use-case';
import { StoreOpeningsController } from './presentation/store-openings.controller';
import { StoreStatusController } from './presentation/store-status.controller';
import { StoreHoursController } from './presentation/store-hours.controller';
import { ORDER_ALERTS_REPOSITORY } from './application/ports/order-alerts.repository';
import { PLATFORM_ORDER_ALERTS } from './application/ports/platform-order-alerts';
import { OrderAlertsHistory } from './application/use-cases/order-alerts-history.use-case';
import { OrderAlertsRead } from './application/use-cases/order-alerts-read.use-case';
import { OrderAlertsSave } from './application/use-cases/order-alerts-save.use-case';
import { PhoneNotificationsOnSystem } from './application/use-cases/phone-notifications-on-system.use-case';
import { PhoneNotificationsOn } from './application/use-cases/phone-notifications-on.use-case';
import { OrderAlertsController } from './presentation/order-alerts.controller';
import { CATEGORY_PROPOSALS_SETTING_REPOSITORY } from './application/ports/category-proposals-setting.repository';
import { MayProposeCategoriesSystem } from './application/use-cases/may-propose-categories-system.use-case';
import { MayProposeCategories } from './application/use-cases/may-propose-categories.use-case';
import { ChangeCategoryProposalsUseCase } from './application/use-cases/change-category-proposals.use-case';
import { CategoryProposalsSettingController } from './presentation/category-proposals-setting.controller';
import {
  BUSINESS_ACTIVITY_DIRECTORY,
  BUSINESS_ACTIVITY_LABELS,
  BUSINESS_ACTIVITY_CHECKLISTS,
  type BusinessActivityLabels,
} from './application/ports/business-activity-directory';
import {
  SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY,
  type SellerActivityChangeRequestRepository,
} from './application/ports/seller-activity-change-request.repository';
import { ActivityRequestApprove } from './application/use-cases/activity-request-approve.use-case';
import { ActivityRequestTurnDown } from './application/use-cases/activity-request-turn-down.use-case';
import { ActivityRequestsBulkDecide } from './application/use-cases/activity-requests-bulk-decide.use-case';
import { ActivityRequestsCount } from './application/use-cases/activity-requests-count.use-case';
import { ActivityRequestsExport } from './application/use-cases/activity-requests-export.use-case';
import { ActivityRequestsList } from './application/use-cases/activity-requests-list.use-case';
import { OwnActivityRequestCreate } from './application/use-cases/own-activity-request-create.use-case';
import { OwnActivityRequestWithdraw } from './application/use-cases/own-activity-request-withdraw.use-case';
import { OwnActivityRequestsRead } from './application/use-cases/own-activity-requests-read.use-case';
import {
  ActivityRequestsAdminController,
  OwnActivityRequestsController,
} from './presentation/activity-change-requests.controller';
import { SELLER_ACTIVITY_REQUEST_REPOSITORY } from './application/ports/seller-activity-request.repository';
import {
  SELLER_BUSINESS_ACTIVITY_REPOSITORY,
  type SellerBusinessActivityRepository,
} from './application/ports/seller-business-activity.repository';
import { SellerActivitiesGetUseCase } from './application/use-cases/seller-activities-get.use-case';
import { SellerActivitiesSetUseCase } from './application/use-cases/seller-activities-set.use-case';
import { SellerBusinessActivities } from './application/use-cases/seller-business-activities.use-case';
import { SellerActivityMove } from './application/use-cases/seller-activity-move.use-case';
import { SellerActivityUsage } from './application/use-cases/seller-activity-usage.use-case';
import { SellerBusinessActivitiesSystem } from './application/use-cases/seller-business-activities-system.use-case';
import { SellerBusinessActivitiesReview } from './application/use-cases/seller-business-activities-review.use-case';
import { CultureApprovedMembers } from './application/use-cases/culture-approved-members.use-case';
import { CultureDemoteApprovals } from './application/use-cases/culture-demote-approvals.use-case';
import { CultureDemoteApprovalsSystem } from './application/use-cases/culture-demote-approvals-system.use-case';
import {
  SELLERS_CULTURE_DEMOTE_PORT,
  type CultureDemotePort,
} from './contracts/culture-demote.port';
import { SellerApprovedCultures } from './application/use-cases/seller-approved-cultures.use-case';
import { SellerApprovedCulturesSystem } from './application/use-cases/seller-approved-cultures-system.use-case';
import { RecheckCultureCertificates } from './application/use-cases/recheck-culture-certificates.use-case';
import { RecheckCulturesOfIssuer } from './application/use-cases/recheck-cultures-of-issuer.use-case';
import { ApplySignupCultures } from './application/use-cases/apply-signup-cultures.use-case';
import { SeedSellerCultures } from './application/use-cases/seed-seller-cultures.use-case';
import { SeedServiceAreas } from './application/use-cases/seed-service-areas.use-case';
import { seedServiceAreasJob } from './presentation/jobs/seed-service-areas.job';
import { FillOperatingPostcodes } from './application/use-cases/fill-operating-postcodes.use-case';
import { fillOperatingPostcodesJob } from './presentation/jobs/fill-operating-postcodes.job';
import { SELLER_AREA_STAMPS } from './application/ports/seller-area-stamps';
import { SERVICE_AREA_SET_LOCK } from './application/ports/service-area-set-lock';
import { AREA_SELLER_COUNTS, type AreaSellerCounts } from './application/ports/area-seller-counts';
import { ServiceAreaManageProbe } from './application/use-cases/service-area-manage-probe.use-case';
import { ServiceAreaSwitchesView } from './application/use-cases/service-area-switches-view.use-case';
import { ServiceAreaSwitchUseCase } from './application/use-cases/service-area-switch.use-case';
import { ServiceAreaHistory } from './application/use-cases/service-area-history.use-case';
import { ServiceAreaSwitchesController } from './presentation/service-area-switches.controller';
import { ServiceAreaEditorController } from './presentation/service-area-editor.controller';
import { ServiceAreaArchiveUseCase } from './application/use-cases/service-area-archive.use-case';
import { ServiceAreaCheck } from './application/use-cases/service-area-check.use-case';
import { ServiceAreaArchiveCheck } from './application/use-cases/service-area-archive-check.use-case';
import { ServiceAreaCreateUseCase } from './application/use-cases/service-area-create.use-case';
import { ServiceAreaEditUseCase } from './application/use-cases/service-area-edit.use-case';
import { ServiceAreaRead } from './application/use-cases/service-area-read.use-case';
import {
  SERVICE_AREA_OUTLINE_BUILDER,
  SERVICE_AREA_RULES,
  type ServiceAreaRuleSource,
} from './application/ports/service-area-rules';
import {
  SERVICE_AREA_STORE,
  ServiceAreaSeeds,
  type ServiceAreaStore,
} from '../../platform/market-config/service-area-store';
import { seedSellerCulturesJob } from './presentation/jobs/seed-seller-cultures.job';
import { SellerCultureDecide } from './application/use-cases/seller-culture-decide.use-case';
import { SellerCulturesAdminList } from './application/use-cases/seller-cultures-admin-list.use-case';
import { SellerCulturesOwn } from './application/use-cases/seller-cultures-own.use-case';
import { SellerCulturesRequest } from './application/use-cases/seller-cultures-request.use-case';
import { CULTURE_DIRECTORY } from './application/ports/culture-directory';
import { SELLER_CERTIFICATE_DIRECTORY } from './application/ports/seller-certificate-directory';
import { STORE_CERTIFICATE_LABELS } from './application/ports/store-certificate-labels';
import { SELLER_CULTURE_REPOSITORY } from './application/ports/seller-culture.repository';
import {
  SellerCulturesAdminController,
  SellerOwnCulturesController,
} from './presentation/seller-cultures.controller';
import { SellerActivitiesController } from './presentation/seller-activities.controller';
import { SellerActivityController } from './presentation/seller-activity.controller';
import { ListSellerActivity } from './application/use-cases/list-seller-activity.use-case';
import { ExportSellerActivity } from './application/use-cases/export-seller-activity.use-case';
import {
  SUBJECT_ACTIVITY_READER,
  type SubjectActivityReader,
} from '../../platform/audit/subject-activity-reader';
import type { AuditWriter } from '../../platform/audit/audit-writer';
import { changeActorSourceOf, IDENTITY_FACADE, type IdentityFacade } from '../identity';
import type { SellerFileRepository } from './application/ports/seller-file.repository';
import { AllowedProductTypesSystem } from './application/use-cases/allowed-product-types-system.use-case';
import { AllowedProductTypes } from './application/use-cases/allowed-product-types.use-case';
import { DraftingEligibilityOwn } from './application/use-cases/drafting-eligibility.use-case';
import {
  APPROVED_SELLERS,
  type ApprovedSellersReader,
} from './contracts/approved-sellers.contract';
import { ApprovedSellersQuery } from './application/use-cases/approved-sellers.use-case';
import { SellerSetupProgressQuery } from './application/use-cases/seller-setup-progress.use-case';
import { BusinessRecheckQuery } from './application/use-cases/business-recheck.use-case';
import { SellerTaxRegistration } from './application/use-cases/seller-tax-registration.use-case';
import { RequestedBusinessActivitiesOwn } from './application/use-cases/requested-business-activities-own.use-case';
import { SellingEligibilitySystem } from './application/use-cases/selling-eligibility-system.use-case';
import { SellingEligibility } from './application/use-cases/selling-eligibility.use-case';
import { SELLERS_PERMISSIONS } from './contracts/permissions';
import { SELLERS_STEP_UP_ACTIONS } from './contracts/step-up';
import { SELLER_PURGE_MARK, type SellerPurgeMark } from './contracts/seller-purge-mark.contract';
import { APPROVED_SELLER_ZONES } from './contracts/approved-seller-zones.contract';
import {
  SELLER_SETUP_PROGRESS,
  type SellerSetupProgressReader,
} from './contracts/seller-setup-progress.contract';
import {
  SELLER_BUSINESS_RECHECK,
  type SellerBusinessRecheckReader,
} from './contracts/seller-business-recheck.contract';
import {
  SELLER_TAX_REGISTRATION,
  type SellerTaxRegistrationReader,
} from './contracts/seller-tax-registration.contract';
import { SELLERS_FACADE } from './contracts/sellers.facade';
import { SELLER_AI_SWITCH } from '../../platform/ai/seller-ai-switch';
import { FacadeSellerAiSwitch } from './infrastructure/facade-seller-ai-switch';
import type { SellersFacade } from './contracts/sellers.facade';
import { SELLERS_AUDIT_ACTIONS } from './domain/audit';
import { OwnZoneRead } from './application/use-cases/own-zone-read.use-case';
import { StoreSettingsMinimumOrderHistory } from './application/use-cases/store-settings-minimum-order-history.use-case';
import { StoreSettingsRead } from './application/use-cases/store-settings-read.use-case';
import { StoreSettingsSaveMinimumOrder } from './application/use-cases/store-settings-save-minimum-order.use-case';
import { OwnZoneController } from './presentation/own-zone.controller';
import { StoreSettingsController } from './presentation/store-settings.controller';
import { SELLERS_EVENTS } from './domain/events';
import { sellerProviders } from './infrastructure/seller-providers';
import {
  SELLERS_BUSINESS_MATCH_FACADE,
  type SellersBusinessMatchFacade,
} from './contracts/sellers-business-match.facade';
import { SameBusiness } from './application/use-cases/same-business.use-case';
import { SameOwner } from './application/use-cases/same-owner.use-case';
import { SELLERS_BUSINESS_IDENTIFIER_CHECK } from './contracts/business-identifier-check';
import { purgeExpiredJob } from './presentation/jobs/purge-expired.job';
import { sweepOrphanStoreImageFilesJob } from './presentation/jobs/sweep-orphan-store-image-files.job';
import { reconcileDecisionsJob } from './presentation/jobs/reconcile-decisions.job';
import { ReviewDecisionController } from './presentation/review-decision.controller';
import { decisionSubscriptions } from './presentation/subscribers/decision.subscriptions';
import { backfillSellerFilesJob } from './presentation/jobs/backfill-seller-files.job';
import { ApprovedSellerZonesReaderImplementation } from './presentation/approved-seller-zones.reader';
import { SellersFacadeImplementation } from './presentation/sellers.facade';
import { MyFileController } from './presentation/my-file.controller';
import { ReviewReadController } from './presentation/review-read.controller';
import { ReviewRegisterCheckController } from './presentation/review-register-check.controller';
import { SellerListController } from './presentation/seller-list.controller';
import { ServiceAreaNamesController } from './presentation/service-area-names.controller';
import { OnboardingArea } from './application/use-cases/onboarding-area.use-case';
import {
  AREA_WAITING_POLICY,
  AREA_WAITING_SECRETS,
  AREA_WAITING_STORE,
  type AreaWaitingStore,
} from './application/ports/area-waiting';
import { ConfirmAreaWaiting } from './application/use-cases/confirm-area-waiting.use-case';
import { LeaveAreaWaiting } from './application/use-cases/leave-area-waiting.use-case';
import { ViewAreaWaiting } from './application/use-cases/view-area-waiting.use-case';
import { NotifyOpenedAreas } from './application/use-cases/notify-opened-areas.use-case';
import { PurgeAreaWaiting } from './application/use-cases/purge-area-waiting.use-case';
import { RequestAreaWaiting } from './application/use-cases/request-area-waiting.use-case';
import { SendAreaWaitingConfirmation } from './application/use-cases/send-area-waiting-confirmation.use-case';
import { AreaWaitingController } from './presentation/area-waiting.controller';
import {
  APPLICATION_REMINDER_POLICY,
  APPLICATION_REMINDER_STORE,
  REMINDER_STOP_TOKENS,
} from './application/ports/application-reminders';
import { RemindUnfinishedApplications } from './application/use-cases/remind-unfinished-applications.use-case';
import { SendApplicationReminder } from './application/use-cases/send-application-reminder.use-case';
import { SendApplicationReminderMail } from './application/use-cases/send-application-reminder-mail.use-case';
import { StopApplicationReminders } from './application/use-cases/stop-application-reminders.use-case';
import {
  AdminApplicationReminderController,
  StopApplicationRemindersController,
} from './presentation/application-reminder.controller';
import { remindUnfinishedApplicationsJob } from './presentation/jobs/remind-unfinished-applications.job';
import { applicationReminderMailSubscriptions } from './presentation/subscribers/application-reminder-mail.subscriptions';
import { areaWaitingJobs } from './presentation/jobs/area-waiting.jobs';
import { areaWaitingConfirmationSubscriptions } from './presentation/subscribers/area-waiting-confirmation.subscriptions';
import { OnboardingAreaController } from './presentation/onboarding-area.controller';
import { PublicStoreController } from './presentation/public-store.controller';
import { PublishedStoreList } from './application/use-cases/published-store-list.use-case';
import { PublishedStoreRead } from './application/use-cases/published-store-read.use-case';
import { PublishedStoreSellerId } from './application/use-cases/published-store-seller-id.use-case';
import { PublishedStoreCards } from './application/use-cases/published-store-cards.use-case';
import { PublishedStoreDirectory } from './application/use-cases/published-store-directory.use-case';
import { PublishedStoreSlugs } from './application/use-cases/published-store-slugs.use-case';
import { PublishedStoreSlugsSystem } from './application/use-cases/published-store-slugs-system.use-case';
import { PUBLISHED_STORE_REPOSITORY } from './application/ports/published-store.repository';
import { OBJECT_STORE } from '../../platform/storage/object-store';
import { STORE_IMAGE_PROCESSOR } from './application/ports/store-image-processor';
import { STORE_IMAGE_REPOSITORY } from './application/ports/store-image.repository';
import { STORE_PROFILE_CONTENT_SEALER } from './application/ports/store-profile-content-sealer';
import { STORE_PROFILE_CONTENT_REPOSITORY } from './application/ports/store-profile-content.repository';
import { STORE_PROFILE_LOCALES_POLICY } from './application/ports/store-profile-locales';
import { STORE_TEXT_CLAIM_CHECK } from './application/ports/store-text-claim-check';
import { PUBLISHED_STORE_CONTENT } from './application/store-profile/published-store-content';
import { PublishedStoreImageRead } from './application/use-cases/published-store-image-read.use-case';
import { StoreImageReadOwn } from './application/use-cases/store-image-read-own.use-case';
import { StoreImageRemove } from './application/use-cases/store-image-remove.use-case';
import { StoreImageSave } from './application/use-cases/store-image-save.use-case';
import { StoreProfileClaimTerms } from './application/use-cases/store-profile-claim-terms.use-case';
import { StoreProfileHistory } from './application/use-cases/store-profile-history.use-case';
import { StoreProfileRead } from './application/use-cases/store-profile-read.use-case';
import { StoreProfileSave } from './application/use-cases/store-profile-save.use-case';
import { StoreProfileSaveAbout } from './application/use-cases/store-profile-save-about.use-case';
import { storeProfileProviders } from './infrastructure/store-profile-providers';
import { PublicStoreImageController } from './presentation/public-store-image.controller';
import { StoreProfileController } from './presentation/store-profile.controller';
import {
  ABANDONED_APPLICATION_STORE,
  APPLICATION_RETENTION_POLICY,
  SELLER_ACCESS_ERASER,
  SELLER_DRAFT_WORK,
  SELLER_STANDING_READER,
} from './application/ports/abandoned-applications';
import { SellerWasPurged } from './application/use-cases/seller-was-purged.use-case';
import { PurgeMarkOfSeller } from './application/use-cases/purge-mark-of-seller.use-case';
import { ErasePurgedSellerAcceptances } from './application/use-cases/erase-purged-seller-acceptances.use-case';
import { ErasePurgedSellerAccess } from './application/use-cases/erase-purged-seller-access.use-case';
import { PurgeAbandonedApplications } from './application/use-cases/purge-abandoned-applications.use-case';
import { purgeAbandonedFilesJob } from './presentation/jobs/purge-abandoned-files.job';
import { sellerFilePurgedSubscriptions } from './presentation/subscribers/seller-file-purged.subscriptions';
import { sellerFileSubscriptions } from './presentation/subscribers/seller-file.subscriptions';

/**
 * The Nest token of each dependency name the use cases of sellers share: a use case's
 * dependency object is built from these by {@link useCaseProvider}, so a name always means the
 * same port.
 */
const PORT = {
  unitOfWork: UNIT_OF_WORK,
  files: SELLER_FILE_REPOSITORY,
  slugs: SHOP_SLUG_REPOSITORY,
  policy: SELLER_MARKET_POLICY,
  registered: REGISTERED_SELLER_SOURCE,
  cipher: SELLER_FILE_CIPHER,
  counters: RATE_COUNTER_REPOSITORY,
  counterKeys: RATE_COUNTER_KEYS,
  addressFormats: ADDRESS_FORMATS,
  zones: TIMEZONE_RESOLVER,
  areas: SERVICE_AREAS,
  onboardingAreas: ONBOARDING_AREAS,
  areaNames: AREA_NAME_SOURCE,
  areaNameStore: SERVICE_AREA_NAMES_REPOSITORY,
  list: SELLER_LIST_REPOSITORY,
  locationZones: LOCATION_TIMEZONE_RESOLVER,
  identifierSchemes: BUSINESS_IDENTIFIER_SCHEMES,
  identifierIndex: IDENTIFIER_INDEX,
  registerChecks: REGISTER_CHECK_REPOSITORY,
  registerLookups: BUSINESS_REGISTER_LOOKUPS,
  registerPolicy: REGISTER_LOOKUP_POLICY,
  nameHasher: REGISTER_NAME_HASHER,
  taxProfiles: TAX_PROFILE_REPOSITORY,
  taxRecords: TAX_REGISTRATION_STORE,
  taxControls: TAX_CONTROLS,
  taxChecks: TAX_CHECK_READER,
  taxEvidence: TAX_EVIDENCE_REPOSITORY,
  taxEvidenceVault: TAX_EVIDENCE_VAULT,
  taxEvidenceIntake: TAX_EVIDENCE_INTAKE,
  taxEvidencePolicy: TAX_EVIDENCE_POLICY,
  taxReasons: TAX_REASON_CIPHER,
  placedOrders: SELLER_PLACED_ORDERS,
  abandoned: ABANDONED_APPLICATION_STORE,
  retention: APPLICATION_RETENTION_POLICY,
  waiting: AREA_WAITING_STORE,
  waitingSecrets: AREA_WAITING_SECRETS,
  waitingPolicy: AREA_WAITING_POLICY,
  reminders: APPLICATION_REMINDER_STORE,
  reminderPolicy: APPLICATION_REMINDER_POLICY,
  stopTokens: REMINDER_STOP_TOKENS,
  draftWork: SELLER_DRAFT_WORK,
  accessEraser: SELLER_ACCESS_ERASER,
  listEraser: SELLER_LIST_ERASER,
  standings: SELLER_STANDING_READER,
  buyingGate: BUYING_GATE_READER,
  buyingGatePolicy: BUYING_GATE_POLICY,
  buyingGateStates: BUYING_GATE_STATES,
  termsPolicy: TERMS_ACCEPTANCE_POLICY,
  termsRequests: TERMS_REQUEST_REPOSITORY,
  payoutAccountPolicy: PAYOUT_ACCOUNT_POLICY,
  payoutAccountFacts: PAYOUT_ACCOUNT_FACTS,
  payoutAccountCases: PAYOUT_ACCOUNT_CASE_REPOSITORY,
  unregisteredTopic: UNREGISTERED_SELLERS_TOPIC,
  taxRegistrations: TAX_REGISTRATION_READER,
  approvedNumbers: APPROVED_NUMBER_CHECK_READER,
  setupProgress: SETUP_PROGRESS_READER,
  approvedSellers: APPROVED_SELLERS_PAGE_READER,
  outbox: OUTBOX_WRITER,
  audit: AUDIT_WRITER,
  auditTrail: AUDIT_TRAIL_READER,
  teamMembers: TEAM_MEMBER_LABEL_SOURCE,
  trail: CHANGE_TRAIL,
  revisions: BUSINESS_FILE_REVISION_REPOSITORY,
  sealer: REVISION_CONTENT_SEALER,
  accessReader: SELLER_ACCESS_READER,
  approvedSpans: SELLER_APPROVED_SPANS_SOURCE,
  draftingSwitch: DRAFTING_SWITCH,
  directory: SELLER_ACCOUNT_DIRECTORY,
  accessStates: SELLER_ACCESS_STATE_SOURCE,
  authorisation: AUTHORISATION_CHECK,
  notifier: REVIEWER_NOTIFIER,
  reviewChecks: REVIEW_CHECK_REPOSITORY,
  changesRequests: CHANGES_REQUEST_REPOSITORY,
  noteCipher: CHANGE_NOTE_CIPHER,
  claims: IDENTIFIER_CLAIM_REPOSITORY,
  flags: ADMIN_FLAG_REPOSITORY,
  businessMatch: BUSINESS_MATCH_READER,
  sellingFacts: SELLING_FACTS_REPOSITORY,
  blogAccess: BLOG_ACCESS_REPOSITORY,
  categoryProposalsSetting: CATEGORY_PROPOSALS_SETTING_REPOSITORY,
  aiAccessSetting: AI_ACCESS_SETTING_REPOSITORY,
  orderAlerts: ORDER_ALERTS_REPOSITORY,
  platformOrderAlerts: PLATFORM_ORDER_ALERTS,
  storeHours: STORE_HOURS_REPOSITORY,
  storeHoursLimits: STORE_HOURS_LIMITS_POLICY,
  reviewAnswer: REVIEW_ANSWER_POLICY,
  marketHours: MARKET_HOURS_SOURCE,
  openOrders: STORE_OPEN_ORDERS,
  laterMethods: LATER_ORDER_METHODS,
  contacts: SELLER_OWNER_CONTACT,
  transport: MAIL_TRANSPORT,
  mailTexts: MAIL_TEXTS,
  mailPolicy: SELLER_MAIL_POLICY,
  offerReviewFlags: OFFER_REVIEW_FLAGS_REPOSITORY,
  stepUp: STEP_UP_CONSUMER,
  businessActivities: SELLER_BUSINESS_ACTIVITY_REPOSITORY,
  activityRequests: SELLER_ACTIVITY_REQUEST_REPOSITORY,
  activityChangeRequests: SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY,
  activityLabels: BUSINESS_ACTIVITY_LABELS,
  activityChecklists: BUSINESS_ACTIVITY_CHECKLISTS,
  activityDirectory: BUSINESS_ACTIVITY_DIRECTORY,
  sellerCultures: SELLER_CULTURE_REPOSITORY,
  applySignup: ApplySignupCultures,
  cultureDirectory: CULTURE_DIRECTORY,
  certificateDirectory: SELLER_CERTIFICATE_DIRECTORY,
  storeCertificates: STORE_CERTIFICATE_LABELS,
  storeProfiles: STORE_PROFILE_REPOSITORY,
  adminStoreNames: ADMIN_STORE_NAMES_READER,
  sellerMap: SELLER_MAP_READER,
  publishedStores: PUBLISHED_STORE_REPOSITORY,
  minimumOrderPolicy: MINIMUM_ORDER_POLICY,
  storeContent: STORE_PROFILE_CONTENT_REPOSITORY,
  storeImages: STORE_IMAGE_REPOSITORY,
  contentSealer: STORE_PROFILE_CONTENT_SEALER,
  localesPolicy: STORE_PROFILE_LOCALES_POLICY,
  imageProcessor: STORE_IMAGE_PROCESSOR,
  claimCheck: STORE_TEXT_CLAIM_CHECK,
  contentFilter: ContentFilter,
  publishedContent: PUBLISHED_STORE_CONTENT,
  objectStore: OBJECT_STORE,
  decider: SELLER_ACCESS_DECIDER,
  healthStore: SELLER_HEALTH_STORE,
  healthRoster: SELLER_HEALTH_ROSTER,
  healthRequests: SELLER_HEALTH_REQUEST_STORE,
  healthPolicy: SELLER_HEALTH_POLICY,
  healthSignals: SELLER_HEALTH_SIGNALS,
  ids: ID_GENERATOR,
  clock: CLOCK,
  languages: AREA_NAME_LANGUAGES,
  serviceAreaStore: SERVICE_AREA_STORE,
  serviceAreaSeeds: ServiceAreaSeeds,
  serviceAreaLock: SERVICE_AREA_SET_LOCK,
  documents: SELLER_ACCEPTANCE_FACADE,
  acceptances: SELLER_ACCEPTANCE_FACADE,
  termsRecords: SELLER_ACCEPTANCE_FACADE,
  sellerCounts: AREA_SELLER_COUNTS,
  areaStamps: SELLER_AREA_STAMPS,
  serviceAreaRules: SERVICE_AREA_RULES,
  serviceAreaOutlines: SERVICE_AREA_OUTLINE_BUILDER,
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

/** What the reminders of an unfinished application read (seller sign-up journey PR 4.1). */
const REMINDER_READ_PORTS = {
  unitOfWork: true,
  files: true,
  reminders: true,
  policy: true,
  onboardingAreas: true,
} as const;

/** The ports of the three area saves (ADR-0060 phase 3). */
const SERVICE_AREA_EDITOR_PORTS = {
  unitOfWork: true,
  serviceAreaStore: true,
  serviceAreaLock: true,
  sellerCounts: true,
  areaStamps: true,
  serviceAreaRules: true,
  serviceAreaOutlines: true,
  audit: true,
  stepUp: true,
  ids: true,
  clock: true,
} as const;

/** The ports of the three Offer review flag changes (SEL-25, risk-based Offer approval slice 4). */
const OFFER_REVIEW_FLAG_CHANGE_PORTS = {
  unitOfWork: true,
  offerReviewFlags: true,
  audit: true,
  stepUp: true,
  clock: true,
  ids: true,
} as const;

/** The ports of a seller's own change request and its withdrawal (business activities v2 phase 3). */
const ACTIVITY_REQUEST_SELLER_PORTS = {
  unitOfWork: true,
  activityChangeRequests: true,
  businessActivities: true,
  activityDirectory: true,
  audit: true,
  outbox: true,
  ids: true,
  clock: true,
  counters: true,
  counterKeys: true,
} as const;

/** The ports of an admin's decision on a change request (business activities v2 phase 3). */
const ACTIVITY_REQUEST_DECIDE_PORTS = {
  unitOfWork: true,
  activityChangeRequests: true,
  businessActivities: true,
  activityDirectory: true,
  audit: true,
  outbox: true,
  ids: true,
  clock: true,
} as const;

/** The ports of the buying gate (ADR-0073 decision 3; tax section PR 0.6). */
const BUYING_GATE_PORTS = {
  unitOfWork: true,
  buyingGate: true,
  buyingGatePolicy: true,
  unregisteredTopic: true,
  clock: true,
} as const;

/** The ports of the may-sell contract (slice 9), the buying gate included. */
const SELLING_ELIGIBILITY_PORTS = {
  ...BUYING_GATE_PORTS,
  sellingFacts: true,
  accessReader: true,
  policy: true,
  termsPolicy: true,
  payoutAccountPolicy: true,
} as const;

/** The ports that say where a seller stands with the Seller terms (lawyer's answer 10). */
const TERMS_REQUEST_PORTS = {
  unitOfWork: true,
  termsRequests: true,
  termsPolicy: true,
  clock: true,
} as const;

/** The ports that say where a seller stands without a payout account (lawyer's answer 8). */
const PAYOUT_ACCOUNT_CASE_PORTS = {
  unitOfWork: true,
  payoutAccountCases: true,
  payoutAccountPolicy: true,
  clock: true,
} as const;

/** The ports of the drafting contract (ADR-0071 decision 2), asked by each use case it opens. */
const DRAFTING_PORTS = {
  unitOfWork: true,
  accessReader: true,
  revisions: true,
  draftingSwitch: true,
} as const;

/** The ports of the public store reads (slice 12): the may-sell contract's and the store rows. */
const PUBLISHED_STORE_PORTS = {
  ...SELLING_ELIGIBILITY_PORTS,
  publishedStores: true,
  storeProfiles: true,
  minimumOrderPolicy: true,
  publishedContent: true,
  clock: true,
  onboardingAreas: true,
  areaNames: true,
  areas: true,
} as const;

const ORDER_ALERTS_READ_PORTS = {
  unitOfWork: true,
  orderAlerts: true,
  platformOrderAlerts: true,
} as const;

/** What reads a store's hours (ADR-0064): its rows, its approved zone and the Market's hours. */
const STORE_SCHEDULE_PORTS = {
  unitOfWork: true,
  storeHours: true,
  marketHours: true,
  revisions: true,
  clock: true,
} as const;

const STORE_STATUS_CHANGE_PORTS = {
  ...STORE_SCHEDULE_PORTS,
  storeHoursLimits: true,
  audit: true,
  counters: true,
  counterKeys: true,
} as const;

/** The ports every use case of the seller's own store profile reads with (slice 12 part 2). */
const STORE_PROFILE_READ_PORTS = {
  unitOfWork: true,
  storeProfiles: true,
  storeContent: true,
  storeImages: true,
  contentSealer: true,
  localesPolicy: true,
  trail: true,
} as const;

/** The ports of a question to the business register about a seller's number. */
const REGISTER_RELOOKUP_PORTS = {
  unitOfWork: true,
  files: true,
  registerChecks: true,
  registerLookups: true,
  registerPolicy: true,
  counters: true,
  counterKeys: true,
  taxProfiles: true,
  revisions: true,
  taxRecords: true,
  taxControls: true,
  addressFormats: true,
  identifierSchemes: true,
  cipher: true,
  audit: true,
  clock: true,
  outbox: true,
  ids: true,
} as const;

/** The ports of the reviewer's approve and reject (slice 7a-decide). */
const REVIEW_DECISION_PORTS = {
  unitOfWork: true,
  accessReader: true,
  decider: true,
  registerChecks: true,
  registerPolicy: true,
  reviewChecks: true,
  businessActivities: true,
  activityRequests: true,
  activityChecklists: true,
  areas: true,
  serviceAreaLock: true,
  files: true,
  revisions: true,
  claims: true,
  flags: true,
  slugs: true,
  taxProfiles: true,
  taxRecords: true,
  taxControls: true,
  outbox: true,
  audit: true,
  ids: true,
  clock: true,
} as const;

/**
 * The sellers bounded context (docs/design/domain/sellers.md; ADR-0013), filled slice by slice.
 * Slice 1 binds its outbox writer and events, the file store, the Market policy and the source of
 * registered sellers (identity's seller-access contract); the handler `sellers.create-file` on
 * `identity.seller-registered.v1`; the deploy-time backfill job `sellers.backfill-files`; and the
 * facade with `sellerSummaries` (its two use cases). Slice 2 binds the seller's draft use cases
 * (`my-file.*`, `form-descriptors.read`) with the field cipher, the slug store, the rate
 * counters, the Market formats and the ServiceArea directory. Slice 3 adds the business
 * identifier (scheme adapters chosen by Market configuration, the keyed `IdentifierIndex`, the
 * validate and save use cases) and the tax-registration store (aggregate and repository; its use
 * case waits for the audit writer and the acting-as flag, see the slice 3 note in the data design).
 */
@Module({
  imports: [IdentityModule, LegalModule, ListsModule, LanguagesModule, SettingsModule],
  controllers: [
    MyFileController,
    ReviewReadController,
    ReviewRegisterCheckController,
    SellerTaxReadinessController,
    SellerTaxRegistrationController,
    ReviewDecisionController,
    BlogAccessController,
    AdminStoreHoursController,
    CategoryProposalsSettingController,
    AiAccessSettingController,
    SellerOfferReviewFlagsController,
    SellerActivitiesController,
    SellerActivityController,
    OwnActivityRequestsController,
    ActivityRequestsAdminController,
    SellerOwnCulturesController,
    SellerCulturesAdminController,
    SellerListController,
    MinimumOrderLimitsController,
    ServiceAreaNamesController,
    ServiceAreaSwitchesController,
    ServiceAreaEditorController,
    SellerHealthController,
    OwnSellerHealthController,
    OwnBuyingStatusController,
    OwnTermsRequestController,
    OwnPayoutAccountCaseController,
    PayoutAccountCaseController,
    SellerTermsController,
    OwnTaxRegistrationController,
    StoreSettingsController,
    OrderAlertsController,
    StoreHoursController,
    StoreStatusController,
    StoreOpeningsController,
    OwnZoneController,
    PublicStoreController,
    OnboardingAreaController,
    AreaWaitingController,
    AdminApplicationReminderController,
    StopApplicationRemindersController,
    PublicStoreImageController,
    StoreProfileController,
  ],
  providers: [
    ...[
      CountSellerApplications,
      CountUnhealthySellers,
      CountActivityChangeRequests,
      CountTaxChecks,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SELLERS_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: SellersWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: SELLERS_WORK_QUEUE_FACADE,
      inject: [
        CountSellerApplications,
        CountUnhealthySellers,
        CountActivityChangeRequests,
        CountTaxChecks,
      ],
      useFactory: (
        applications: CountSellerApplications,
        unhealthySellers: CountUnhealthySellers,
        activityChangeRequests: CountActivityChangeRequests,
        taxChecks: CountTaxChecks,
      ) =>
        new SellersWorkQueueFacadeImplementation(
          applications,
          unhealthySellers,
          activityChangeRequests,
          taxChecks,
        ),
    },
    // The highest minimum order a seller may set (Settings > Delivery).
    ...[
      ViewMinimumOrderLimits,
      ViewMinimumOrderLimitHistory,
      ChangeMinimumOrderLimit,
      CancelMinimumOrderLimit,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, MINIMUM_ORDER_LIMIT_ADMIN],
      useFactory: (gate: UseCaseGate, deps: MinimumOrderLimitDependencies) => new type(gate, deps),
    })),
    PersistenceModule.outboxWriterFor('sellers'),
    PersistenceModule.auditWriterFor('sellers'),
    // The ServiceArea store (ADR-0060): sellers' use cases own the admin page and the seed.
    PersistenceModule.serviceAreaStore(),
    PersistenceModule.auditTrailReaderFor('sellers'),
    PersistenceModule.subjectActivityReaderFor('sellers'),
    changeTrailProvider(),
    // The Activity tab (seller page v2, phase 9): every module's audit rows about one seller.
    ...[ListSellerActivity, ExportSellerActivity].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        SELLER_FILE_REPOSITORY,
        SUBJECT_ACTIVITY_READER,
        IDENTITY_FACADE,
        AUTHORISATION_CHECK,
        AUDIT_WRITER,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        files: SellerFileRepository,
        activity: SubjectActivityReader,
        identity: IdentityFacade,
        authorisation: AuthorisationCheck,
        audit: AuditWriter,
        clock: Clock,
      ) =>
        new type(gate, {
          unitOfWork,
          files,
          activity,
          actors: changeActorSourceOf(identity),
          authorisation,
          audit,
          sheetWriter: new ExceljsSheetWriter(),
          clock,
        }),
    })),
    registerEvents('sellers', SELLERS_EVENTS),
    registerAuditActions('sellers', SELLERS_AUDIT_ACTIONS),
    // Pushes its catalogue into the permission registry (identity slice 8a-1, PF 6.1).
    registerPermissions('sellers', SELLERS_PERMISSIONS),
    registerLists('sellers', SELLERS_LISTS),
    registerStepUpActions('sellers', SELLERS_STEP_UP_ACTIONS),
    ...sellerProviders,
    ...storeProfileProviders,
    useCaseProvider(CreateSellerFile, {
      unitOfWork: true,
      files: true,
      policy: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(BackfillSellerFiles, {
      unitOfWork: true,
      files: true,
      policy: true,
      outbox: true,
      registered: true,
      clock: true,
    }),
    useCaseProvider(SearchStoreNames, {
      unitOfWork: true,
      storeProfiles: true,
    }),
    useCaseProvider(ListApprovedStoreNames, { unitOfWork: true, storeProfiles: true }),
    useCaseProvider(AdminSellerNames, { unitOfWork: true, adminStoreNames: true }),
    useCaseProvider(SellerMapSellers, {
      unitOfWork: true,
      accessStates: true,
      sellerMap: true,
      onboardingAreas: true,
      areaNames: true,
    }),
    useCaseProvider(OpenSellerMapPostcode, {
      unitOfWork: true,
      accessStates: true,
      sellerMap: true,
      addressFormats: true,
      onboardingAreas: true,
      areaNames: true,
      audit: true,
    }),
    useCaseProvider(SellerSummaries, {
      unitOfWork: true,
      files: true,
      storeProfiles: true,
      minimumOrderPolicy: true,
    }),
    // Slice 20, the optional minimum order (design 18): store settings over HTTP through
    // StoreSettingsController, under `sellers.store-settings.edit`, approved sellers only.
    // The seller's own zone for the panel's time inputs (special-price windows).
    // Slice 12, the public store reads of the buyer site over HTTP through PublicStoreController
    // (rule `anonymous`; clear columns only, no key unwrapped).
    useCaseProvider(PublishedStoreList, PUBLISHED_STORE_PORTS),
    useCaseProvider(PublishedStoreRead, {
      ...PUBLISHED_STORE_PORTS,
      localesPolicy: true,
      storeCertificates: true,
    }),
    useCaseProvider(PublishedStoreImageRead, { ...PUBLISHED_STORE_PORTS, objectStore: true }),
    // Slice 12 part 2, the seller's own store profile (design 3.7, 6.2) over HTTP through
    // StoreProfileController, under `sellers.store-profile.view` / `.edit`: an approved
    // seller, or a waiting one the drafting contract lets in (ADR-0071 decision 2).
    useCaseProvider(StoreProfileRead, { ...STORE_PROFILE_READ_PORTS, ...DRAFTING_PORTS }),
    useCaseProvider(StoreProfileClaimTerms, { claimCheck: true }),
    useCaseProvider(StoreProfileSaveAbout, {
      ...STORE_PROFILE_READ_PORTS,
      audit: true,
      outbox: true,
      counters: true,
      counterKeys: true,
      claimCheck: true,
      contentFilter: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(StoreProfileSave, {
      ...STORE_PROFILE_READ_PORTS,
      ...DRAFTING_PORTS,
      audit: true,
      outbox: true,
      counters: true,
      counterKeys: true,
      claimCheck: true,
      contentFilter: true,
      imageProcessor: true,
      objectStore: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(StoreProfileHistory, { trail: true }),
    useCaseProvider(StoreImageSave, {
      ...STORE_PROFILE_READ_PORTS,
      ...DRAFTING_PORTS,
      imageProcessor: true,
      objectStore: true,
      audit: true,
      counters: true,
      counterKeys: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(StoreImageRemove, {
      ...STORE_PROFILE_READ_PORTS,
      objectStore: true,
      audit: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(StoreImageReadOwn, {
      ...DRAFTING_PORTS,
      storeProfiles: true,
      storeImages: true,
      objectStore: true,
    }),
    useCaseProvider(PublishedStoreSellerId, PUBLISHED_STORE_PORTS),
    useCaseProvider(PublishedStoreSlugs, PUBLISHED_STORE_PORTS),
    useCaseProvider(PublishedStoreSlugsSystem, PUBLISHED_STORE_PORTS),
    useCaseProvider(PublishedStoreCards, PUBLISHED_STORE_PORTS),
    useCaseProvider(PublishedStoreDirectory, {
      ...PUBLISHED_STORE_PORTS,
      businessActivities: true,
    }),
    useCaseProvider(OwnZoneRead, { unitOfWork: true, revisions: true, adminStoreNames: true }),
    useCaseProvider(StoreSettingsRead, {
      unitOfWork: true,
      storeProfiles: true,
      minimumOrderPolicy: true,
    }),
    // Seller operations P-E: the minimum order's change history, from sellers' own audit rows.
    useCaseProvider(StoreSettingsMinimumOrderHistory, {
      unitOfWork: true,
      storeProfiles: true,
      auditTrail: true,
      teamMembers: true,
    }),
    useCaseProvider(StoreSettingsSaveMinimumOrder, {
      unitOfWork: true,
      storeProfiles: true,
      minimumOrderPolicy: true,
      audit: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(StoreSettingsSaveHandledAllergens, {
      unitOfWork: true,
      storeProfiles: true,
      minimumOrderPolicy: true,
      audit: true,
      counters: true,
      counterKeys: true,
      clock: true,
      outbox: true,
      ids: true,
    }),
    // Panel sound phase 1: the shop's own Order alerts over HTTP through OrderAlertsController.
    useCaseProvider(OrderAlertsRead, ORDER_ALERTS_READ_PORTS),
    useCaseProvider(OrderAlertsSave, {
      ...ORDER_ALERTS_READ_PORTS,
      audit: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(OrderAlertsHistory, { trail: true }),
    // ADR-0064 (seller panel upgrade PR 1.1): the store's hours, over HTTP through
    // StoreHoursController, and the read pair behind the facade's `storeSchedulesOf`.
    useCaseProvider(StoreHoursRead, {
      ...STORE_SCHEDULE_PORTS,
      ...DRAFTING_PORTS,
      storeHoursLimits: true,
    }),
    useCaseProvider(StoreHoursSave, {
      ...DRAFTING_PORTS,
      ...STORE_SCHEDULE_PORTS,
      storeHoursLimits: true,
      audit: true,
      counters: true,
      counterKeys: true,
      claimCheck: true,
      contentFilter: true,
      localesPolicy: true,
    }),
    // The store's status, over HTTP through StoreStatusController.
    useCaseProvider(StoreStatusRead, { ...STORE_SCHEDULE_PORTS, storeHoursLimits: true }),
    useCaseProvider(StoreStatusSetShort, { ...STORE_STATUS_CHANGE_PORTS, ids: true }),
    useCaseProvider(StoreStatusEnd, STORE_STATUS_CHANGE_PORTS),
    useCaseProvider(StoreClosingPreview, {
      ...STORE_SCHEDULE_PORTS,
      storeHoursLimits: true,
      counters: true,
      counterKeys: true,
      openOrders: true,
    }),
    useCaseProvider(StoreClosingSave, {
      ...STORE_STATUS_CHANGE_PORTS,
      ids: true,
      openOrders: true,
      claimCheck: true,
      contentFilter: true,
      localesPolicy: true,
    }),
    // What a buyer sees of it, over HTTP through StoreOpeningsController.
    useCaseProvider(StoreOpeningsRead, { ...STORE_SCHEDULE_PORTS, laterMethods: true }),
    useCaseProvider(StoreSchedules, STORE_SCHEDULE_PORTS),
    useCaseProvider(StoreSchedulesSystem, STORE_SCHEDULE_PORTS),
    useCaseProvider(SellingSpans, { ...STORE_SCHEDULE_PORTS, approvedSpans: true }),
    useCaseProvider(SellingSpansSystem, { ...STORE_SCHEDULE_PORTS, approvedSpans: true }),
    useCaseProvider(StoreBreaks, STORE_SCHEDULE_PORTS),
    // Web Push: the read pair behind the facade's `phoneNotificationsOn`.
    useCaseProvider(PhoneNotificationsOn, ORDER_ALERTS_READ_PORTS),
    useCaseProvider(PhoneNotificationsOnSystem, ORDER_ALERTS_READ_PORTS),
    // Slice 2, the seller's draft (design 6.2), over HTTP through MyFileController, under
    // `sellers.business-identity.edit`: since identity slice 8a-1 the registry declares it and
    // the Seller Owner holds it through the seller system role; an account without it gets
    // access.denied.
    useCaseProvider(MyFileRead, {
      unitOfWork: true,
      files: true,
      revisions: true,
      changesRequests: true,
      noteCipher: true,
      sealer: true,
      activityRequests: true,
      slugs: true,
      accessReader: true,
      policy: true,
      identifierSchemes: true,
      cipher: true,
      addressFormats: true,
      zones: true,
      areas: true,
      registerChecks: true,
      registerPolicy: true,
      clock: true,
    }),
    useCaseProvider(MyFileActivitiesRead, {
      unitOfWork: true,
      files: true,
      activityRequests: true,
      businessActivities: true,
    }),
    useCaseProvider(MyFileActivitiesSave, {
      unitOfWork: true,
      files: true,
      activityRequests: true,
      activityDirectory: true,
      policy: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(MyFileSaveGeneral, {
      contentFilter: true,
      unitOfWork: true,
      files: true,
      revisions: true,
      outbox: true,
      policy: true,
      cipher: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(MyFileSaveAddress, {
      unitOfWork: true,
      files: true,
      revisions: true,
      outbox: true,
      policy: true,
      cipher: true,
      counters: true,
      counterKeys: true,
      addressFormats: true,
      zones: true,
      areas: true,
      serviceAreaLock: true,
      locationZones: true,
      clock: true,
    }),
    useCaseProvider(MyFileSaveSlug, {
      unitOfWork: true,
      files: true,
      slugs: true,
      revisions: true,
      outbox: true,
      policy: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(MyFileSaveTaxRegistration, {
      unitOfWork: true,
      files: true,
      revisions: true,
      outbox: true,
      policy: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(MyFileCheckSlug, {
      unitOfWork: true,
      slugs: true,
      policy: true,
      files: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    // Slice 3, the business identifier (design 4.2, 6.2): validate (format and checksum only) and save.
    useCaseProvider(MyFileValidateIdentifier, {
      unitOfWork: true,
      identifierSchemes: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    // Slice 4a: the save also asks the Market's register (design 7.7); the reviewer reads the
    // state of a file's current identifier (no call, no decryption).
    useCaseProvider(MyFileSaveIdentifier, {
      nameHasher: true,
      contentFilter: true,
      unitOfWork: true,
      files: true,
      revisions: true,
      outbox: true,
      policy: true,
      identifierSchemes: true,
      identifierIndex: true,
      cipher: true,
      counters: true,
      counterKeys: true,
      registerChecks: true,
      registerLookups: true,
      registerPolicy: true,
      taxProfiles: true,
      addressFormats: true,
      clock: true,
    }),
    // Seller sign-up PR 2.2 (ADR-0071 decision 3): the Owner confirms the registered name.
    useCaseProvider(MyFileConfirmRegisterName, {
      nameHasher: true,
      contentFilter: true,
      unitOfWork: true,
      files: true,
      revisions: true,
      outbox: true,
      policy: true,
      identifierSchemes: true,
      cipher: true,
      counters: true,
      counterKeys: true,
      registerChecks: true,
      registerLookups: true,
      registerPolicy: true,
      taxProfiles: true,
      addressFormats: true,
      clock: true,
    }),
    // Slice 5b: submit, withdraw, the handler that tells the reviewers, and the real zone read.
    useCaseProvider(MyFileDocumentsRead, { documents: true }),
    useCaseProvider(MyFileSubmit, {
      changesRequests: true,
      documents: true,
      reviewAnswer: true,
      unitOfWork: true,
      files: true,
      slugs: true,
      revisions: true,
      audit: true,
      outbox: true,
      policy: true,
      identifierSchemes: true,
      areas: true,
      serviceAreaLock: true,
      addressFormats: true,
      cipher: true,
      sealer: true,
      accessReader: true,
      ids: true,
      registerChecks: true,
      registerLookups: true,
      registerPolicy: true,
      taxProfiles: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(MyFileWithdraw, {
      accessReader: true,
      unitOfWork: true,
      files: true,
      revisions: true,
      audit: true,
      outbox: true,
      counters: true,
      counterKeys: true,
      clock: true,
    }),
    useCaseProvider(AfterSubmission, {
      unitOfWork: true,
      revisions: true,
      counters: true,
      counterKeys: true,
      notifier: true,
      clock: true,
    }),
    useCaseProvider(SellerTaxRegistration, { unitOfWork: true, taxRegistrations: true }),
    useCaseProvider(BusinessRecheckQuery, {
      unitOfWork: true,
      approvedNumbers: true,
      registerLookups: true,
      registerPolicy: true,
      clock: true,
    }),
    useCaseProvider(ApprovedSellersQuery, { unitOfWork: true, approvedSellers: true }),
    useCaseProvider(SellerSetupProgressQuery, { unitOfWork: true, setupProgress: true }),
    useCaseProvider(ApprovedSellerZones, { unitOfWork: true, revisions: true }),
    useCaseProvider(ApprovedSellerZonesSystem, { unitOfWork: true, revisions: true }),
    // Slice 7a-read, the review page (design 6.2, 8.3, 9): decrypts one seller's revisions under
    // `sellers.business-details.view` and audits each read in its own unit.
    useCaseProvider(ReviewRead, {
      unitOfWork: true,
      files: true,
      revisions: true,
      sealer: true,
      changesRequests: true,
      noteCipher: true,
      registerChecks: true,
      registerPolicy: true,
      taxRecords: true,
      reviewChecks: true,
      acceptances: true,
      accessReader: true,
      identifierSchemes: true,
      onboardingAreas: true,
      areas: true,
      policy: true,
      areaNames: true,
      audit: true,
      clock: true,
    }),
    // The admin seller page of a seller with no submission yet: no business detail opened.
    useCaseProvider(DraftProgressRead, {
      reminders: true,
      unitOfWork: true,
      files: true,
      revisions: true,
      directory: true,
      policy: true,
      onboardingAreas: true,
      areaNames: true,
    }),
    useCaseProvider(ReviewRegisterCheckRead, {
      unitOfWork: true,
      files: true,
      revisions: true,
      registerChecks: true,
      registerPolicy: true,
      clock: true,
    }),
    // Seller sign-up PR 2.1b: a reviewer asks the register again (design 6.5, 7.7).
    useCaseProvider(ReviewRegisterRelookup, REGISTER_RELOOKUP_PORTS),
    // Seller sign-up PR 2.2: a registered name is deleted when the register withdraws it.
    useCaseProvider(ReviewRemoveRegisterName, {
      unitOfWork: true,
      files: true,
      revisions: true,
      registerChecks: true,
      sealer: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    // Tax section PR 0.5: the GST card of the admin seller page (ADR-0073 decisions 2.6, 2.7, 3, 10).
    useCaseProvider(TaxRegistrationCheck, REGISTER_RELOOKUP_PORTS),
    // Tax section PR 1.2: the same question, asked by the monthly job.
    useCaseProvider(RecheckRegisters, { ...REGISTER_RELOOKUP_PORTS, taxChecks: true }),
    {
      provide: TaxRegistrationRead,
      inject: [
        USE_CASE_GATE,
        PORT.unitOfWork,
        PORT.revisions,
        PORT.taxProfiles,
        PORT.taxRecords,
        PORT.taxEvidence,
        PORT.taxReasons,
        PORT.registerChecks,
        PORT.registerPolicy,
        IDENTITY_FACADE,
        PORT.buyingGatePolicy,
        PORT.unregisteredTopic,
        PORT.clock,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        revisions: BusinessFileRevisionRepository,
        taxProfiles: TaxProfileRepository,
        taxRecords: TaxRegistrationStore,
        taxEvidence: TaxEvidenceRepository,
        taxReasons: TaxReasonCipher,
        registerChecks: RegisterCheckRepository,
        registerPolicy: RegisterLookupPolicy,
        identity: IdentityFacade,
        buyingGatePolicy: BuyingGatePolicy,
        unregisteredTopic: UnregisteredSellersTopic,
        clock: Clock,
      ) =>
        new TaxRegistrationRead(gate, {
          unitOfWork,
          revisions,
          taxProfiles,
          taxRecords,
          taxEvidence,
          taxReasons,
          registerChecks,
          registerPolicy,
          actors: changeActorSourceOf(identity),
          buyingGatePolicy,
          unregisteredTopic,
          clock,
        }),
    },
    useCaseProvider(TaxReadinessRead, {
      unitOfWork: true,
      taxRecords: true,
      buyingGatePolicy: true,
      unregisteredTopic: true,
      clock: true,
    }),
    useCaseProvider(OwnBuyingStatus, BUYING_GATE_PORTS),
    useCaseProvider(SweepBuyingGate, {
      ...BUYING_GATE_PORTS,
      buyingGateStates: true,
      sellingFacts: true,
      termsPolicy: true,
      payoutAccountPolicy: true,
      outbox: true,
      ids: true,
    }),
    useCaseProvider(AskSellerTerms, {
      ...TERMS_REQUEST_PORTS,
      buyingGateStates: true,
      sellingFacts: true,
      accessReader: true,
      termsRecords: true,
      outbox: true,
      ids: true,
    }),
    useCaseProvider(SendTermsMail, {
      ...TERMS_REQUEST_PORTS,
      termsRecords: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    useCaseProvider(OwnTermsRequest, TERMS_REQUEST_PORTS),
    useCaseProvider(AcceptOwnTerms, {
      unitOfWork: true,
      termsRecords: true,
      termsRequests: true,
      clock: true,
    }),
    useCaseProvider(SellerTermsRead, { ...TERMS_REQUEST_PORTS, files: true }),
    useCaseProvider(FollowPayoutAccounts, {
      ...PAYOUT_ACCOUNT_CASE_PORTS,
      buyingGateStates: true,
      sellingFacts: true,
      accessReader: true,
      payoutAccountFacts: true,
      outbox: true,
      ids: true,
    }),
    useCaseProvider(SendPayoutAccountMail, {
      ...PAYOUT_ACCOUNT_CASE_PORTS,
      payoutAccountFacts: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    useCaseProvider(PayoutAccountReviewOpen, {
      ...PAYOUT_ACCOUNT_CASE_PORTS,
      payoutAccountFacts: true,
    }),
    useCaseProvider(OwnPayoutAccountCase, PAYOUT_ACCOUNT_CASE_PORTS),
    useCaseProvider(PayoutAccountCaseRead, { ...PAYOUT_ACCOUNT_CASE_PORTS, files: true }),
    // Tax section PR 4.1: what a seller reports about its own registration.
    useCaseProvider(OwnTaxRegistrationRead, {
      unitOfWork: true,
      revisions: true,
      taxProfiles: true,
      taxRecords: true,
      clock: true,
    }),
    useCaseProvider(OwnTaxReportCreate, REGISTER_RELOOKUP_PORTS),
    useCaseProvider(OwnTaxReportWithdraw, {
      unitOfWork: true,
      taxRecords: true,
      counters: true,
      counterKeys: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(TaxReportTurnDown, {
      unitOfWork: true,
      taxRecords: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(TaxRegistrationDraftPrepare, {
      unitOfWork: true,
      revisions: true,
      taxProfiles: true,
      taxRecords: true,
      taxControls: true,
      taxEvidence: true,
      taxReasons: true,
      registerChecks: true,
      placedOrders: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(TaxRegistrationApply, {
      unitOfWork: true,
      files: true,
      revisions: true,
      taxProfiles: true,
      taxRecords: true,
      taxControls: true,
      taxEvidence: true,
      registerChecks: true,
      flags: true,
      stepUp: true,
      audit: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(TaxEvidenceUpload, {
      unitOfWork: true,
      files: true,
      taxEvidence: true,
      taxEvidenceVault: true,
      taxEvidenceIntake: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(TaxEvidenceRemove, {
      unitOfWork: true,
      files: true,
      taxEvidence: true,
      taxEvidenceVault: true,
      taxEvidenceIntake: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(TaxEvidenceDownload, {
      unitOfWork: true,
      files: true,
      taxEvidence: true,
      taxEvidenceVault: true,
      taxEvidenceIntake: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(PurgeTaxEvidence, {
      unitOfWork: true,
      taxRecords: true,
      taxEvidence: true,
      taxEvidenceVault: true,
      taxEvidencePolicy: true,
      clock: true,
    }),
    // Slice 7a-decide, the reviewer's decision (design 3.1, 7.3): approve and reject under
    // `identity.seller-access.approve`, the manual register check under `sellers.seller-file.review`,
    // and the two paths that finish a decision whose request died: the handler of identity's
    // decision events and the reconciliation job.
    useCaseProvider(ReviewApprove, REVIEW_DECISION_PORTS),
    useCaseProvider(ReviewReject, REVIEW_DECISION_PORTS),
    useCaseProvider(ReviewRequestChanges, {
      unitOfWork: true,
      files: true,
      revisions: true,
      changesRequests: true,
      noteCipher: true,
      accessReader: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(ReviewChecklistRead, {
      unitOfWork: true,
      files: true,
      revisions: true,
      reviewChecks: true,
      businessActivities: true,
      activityRequests: true,
      activityChecklists: true,
    }),
    useCaseProvider(ReviewRecordManualCheck, {
      unitOfWork: true,
      files: true,
      revisions: true,
      reviewChecks: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CloseDecision, {
      unitOfWork: true,
      files: true,
      revisions: true,
      claims: true,
      flags: true,
      slugs: true,
      taxProfiles: true,
      registerChecks: true,
      taxRecords: true,
      taxControls: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(ReconcileDecisions, {
      unitOfWork: true,
      decider: true,
      accessReader: true,
      files: true,
      revisions: true,
      claims: true,
      flags: true,
      slugs: true,
      taxProfiles: true,
      registerChecks: true,
      taxRecords: true,
      taxControls: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    // Slices 6 and 6b, the admin seller list (design 6.2, 7.8), over HTTP through
    // SellerListController, under `sellers.seller.view`; the row status, the owner and the
    // identity-state tabs only for an actor that also holds `identity.seller-access.view`.
    useCaseProvider(SellerList, {
      unitOfWork: true,
      list: true,
      directory: true,
      authorisation: true,
      onboardingAreas: true,
      healthStore: true,
      clock: true,
      areaNames: true,
    }),
    // The Sellers super list (list 15) and its export, over HTTP through SellerListController,
    // under `sellers.seller.view`; the status probe asks the gate for
    // `identity.seller-access.view` (the status, the owner and the identity state tabs).
    {
      provide: SellerStatusViewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new SellerStatusViewProbe(gate),
    },
    {
      provide: TaxCheckViewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new TaxCheckViewProbe(gate),
    },
    ...[SellerListQuery, SellerListExport].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        PORT.unitOfWork,
        PORT.list,
        PORT.directory,
        PORT.onboardingAreas,
        PORT.healthStore,
        PORT.clock,
        PORT.areaNames,
        OWN_COMMISSION_RATES,
        SellerStatusViewProbe,
        TaxCheckViewProbe,
        PORT.taxChecks,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SellerSuperListDependencies['unitOfWork'],
        list: SellerSuperListDependencies['list'],
        directory: SellerSuperListDependencies['directory'],
        onboardingAreas: SellerSuperListDependencies['onboardingAreas'],
        healthStore: SellerSuperListDependencies['healthStore'],
        clock: SellerSuperListDependencies['clock'],
        areaNames: SellerSuperListDependencies['areaNames'],
        ownRates: OwnCommissionRates,
        statusProbe: SellerStatusViewProbe,
        taxCheckProbe: TaxCheckViewProbe,
        taxChecks: SellerSuperListDependencies['taxChecks'],
      ) =>
        new type(gate, {
          unitOfWork,
          list,
          directory,
          onboardingAreas,
          healthStore,
          clock,
          areaNames,
          ownRates,
          statusProbe,
          taxCheckProbe,
          taxChecks,
          sheetWriter: new ExceljsSheetWriter(),
        }),
    })),
    // The same list and export limited to the sellers the seller map's filters left (seller map PR 4,
    // ADR-0074), for `dashboard` through the facade.
    {
      provide: BusinessDetailsViewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new BusinessDetailsViewProbe(gate),
    },
    ...[MapSellerList, MapSellerExport].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        PORT.unitOfWork,
        PORT.list,
        PORT.directory,
        PORT.onboardingAreas,
        PORT.healthStore,
        PORT.clock,
        PORT.areaNames,
        PORT.addressFormats,
        PORT.audit,
        OWN_COMMISSION_RATES,
        SellerStatusViewProbe,
        BusinessDetailsViewProbe,
        TaxCheckViewProbe,
        PORT.taxChecks,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: MapSellerListDependencies['unitOfWork'],
        list: MapSellerListDependencies['list'],
        directory: MapSellerListDependencies['directory'],
        onboardingAreas: MapSellerListDependencies['onboardingAreas'],
        healthStore: MapSellerListDependencies['healthStore'],
        clock: MapSellerListDependencies['clock'],
        areaNames: MapSellerListDependencies['areaNames'],
        addressFormats: MapSellerListDependencies['addressFormats'],
        audit: MapSellerListDependencies['audit'],
        ownRates: OwnCommissionRates,
        statusProbe: SellerStatusViewProbe,
        detailsProbe: BusinessDetailsViewProbe,
        taxCheckProbe: TaxCheckViewProbe,
        taxChecks: MapSellerListDependencies['taxChecks'],
      ) =>
        new type(gate, {
          unitOfWork,
          list,
          directory,
          onboardingAreas,
          healthStore,
          clock,
          areaNames,
          addressFormats,
          audit,
          ownRates,
          statusProbe,
          detailsProbe,
          taxCheckProbe,
          taxChecks,
          sheetWriter: new ExceljsSheetWriter(),
        }),
    })),
    // Editable service area names (ADR-0041), over HTTP through ServiceAreaNamesController: the
    // page under `sellers.seller.view`, the edit under `sellers.service-area.edit`.
    {
      provide: ServiceAreaEditProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ServiceAreaEditProbe(gate),
    },
    {
      provide: ServiceAreaNamesList,
      inject: [
        USE_CASE_GATE,
        PORT.onboardingAreas,
        PORT.areaNames,
        PORT.languages,
        ServiceAreaEditProbe,
      ],
      useFactory: (
        gate: UseCaseGate,
        onboardingAreas: ServiceAreaNamesListDependencies['onboardingAreas'],
        areaNames: ServiceAreaNamesListDependencies['areaNames'],
        languages: ServiceAreaNamesListDependencies['languages'],
        editProbe: ServiceAreaEditProbe,
      ) => new ServiceAreaNamesList(gate, { onboardingAreas, areaNames, languages, editProbe }),
    },
    {
      provide: AREA_NAME_LANGUAGES,
      inject: [LANGUAGES_FACADE],
      useFactory: (facade: LanguagesFacade): AreaNameLanguages => ({
        writable: (context) => facade.writableLanguages(context),
      }),
    },
    // The switches and History of the Service areas page (ADR-0060 phase 2), over HTTP through
    // ServiceAreaSwitchesController: the reads under `sellers.seller.view`, the switch under the
    // protected `sellers.service-area.manage` with a fresh two-step code.
    {
      provide: ServiceAreaManageProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ServiceAreaManageProbe(gate),
    },
    {
      provide: ServiceAreaSwitchesView,
      inject: [
        USE_CASE_GATE,
        PORT.unitOfWork,
        PORT.serviceAreaStore,
        PORT.sellerCounts,
        PORT.areas,
        PORT.waiting,
        ServiceAreaManageProbe,
        PORT.serviceAreaRules,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        serviceAreaStore: ServiceAreaStore,
        sellerCounts: AreaSellerCounts,
        areas: ServiceAreas,
        waiting: AreaWaitingStore,
        manageProbe: ServiceAreaManageProbe,
        serviceAreaRules: ServiceAreaRuleSource,
      ) =>
        new ServiceAreaSwitchesView(gate, {
          unitOfWork,
          serviceAreaStore,
          sellerCounts,
          areas,
          waiting,
          manageProbe,
          serviceAreaRules,
        }),
    },
    // Add, edit and archive an area (ADR-0060 phase 3), over HTTP through
    // ServiceAreaEditorController: the protected `sellers.service-area.manage` with a fresh
    // two-step code (`sellers.service-area.save`); the form read under `sellers.seller.view`.
    useCaseProvider(ServiceAreaCreateUseCase, SERVICE_AREA_EDITOR_PORTS),
    useCaseProvider(ServiceAreaEditUseCase, SERVICE_AREA_EDITOR_PORTS),
    useCaseProvider(ServiceAreaArchiveUseCase, SERVICE_AREA_EDITOR_PORTS),
    useCaseProvider(ServiceAreaArchiveCheck, {
      unitOfWork: true,
      serviceAreaStore: true,
      areaStamps: true,
    }),
    useCaseProvider(ServiceAreaCheck, {
      unitOfWork: true,
      serviceAreaStore: true,
      sellerCounts: true,
      areaStamps: true,
      serviceAreaRules: true,
      serviceAreaOutlines: true,
    }),
    useCaseProvider(ServiceAreaRead, {
      unitOfWork: true,
      serviceAreaStore: true,
      sellerCounts: true,
      serviceAreaRules: true,
    }),
    useCaseProvider(ServiceAreaSwitchUseCase, {
      unitOfWork: true,
      serviceAreaStore: true,
      serviceAreaLock: true,
      audit: true,
      stepUp: true,
      ids: true,
      clock: true,
    }),
    {
      provide: ServiceAreaHistory,
      inject: [USE_CASE_GATE, PORT.unitOfWork, PORT.serviceAreaStore, IDENTITY_FACADE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        serviceAreaStore: ServiceAreaStore,
        identity: IdentityFacade,
      ) =>
        new ServiceAreaHistory(gate, {
          unitOfWork,
          serviceAreaStore,
          actors: changeActorSourceOf(identity),
        }),
    },
    useCaseProvider(ServiceAreaNamesEdit, {
      unitOfWork: true,
      areaNameStore: true,
      onboardingAreas: true,
      areaNames: true,
      languages: true,
      audit: true,
      clock: true,
    }),
    // The postcode check of the public sell page (rule `anonymous`), through OnboardingAreaController.
    useCaseProvider(OnboardingArea, { addressFormats: true, areas: true }),
    // The waiting list of areas that take no sellers yet (seller sign-up journey PR 1.4).
    useCaseProvider(RequestAreaWaiting, {
      unitOfWork: true,
      addressFormats: true,
      areas: true,
      waiting: true,
      waitingSecrets: true,
      waitingPolicy: true,
      counters: true,
      counterKeys: true,
      outbox: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(ViewAreaWaiting, {
      unitOfWork: true,
      waiting: true,
      waitingSecrets: true,
      clock: true,
    }),
    useCaseProvider(ConfirmAreaWaiting, {
      unitOfWork: true,
      waiting: true,
      waitingSecrets: true,
      clock: true,
    }),
    useCaseProvider(LeaveAreaWaiting, {
      unitOfWork: true,
      waiting: true,
      waitingSecrets: true,
      clock: true,
    }),
    useCaseProvider(SendAreaWaitingConfirmation, {
      unitOfWork: true,
      waiting: true,
      waitingSecrets: true,
      waitingPolicy: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
      clock: true,
    }),
    useCaseProvider(NotifyOpenedAreas, {
      unitOfWork: true,
      areas: true,
      waiting: true,
      waitingPolicy: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
      clock: true,
    }),
    useCaseProvider(PurgeAreaWaiting, {
      unitOfWork: true,
      waiting: true,
      waitingPolicy: true,
      clock: true,
    }),
    registerJobsFrom(
      'sellers',
      [NotifyOpenedAreas, PurgeAreaWaiting],
      (notify: NotifyOpenedAreas, purge: PurgeAreaWaiting) => areaWaitingJobs(notify, purge),
    ),
    registerSubscriptionsFrom(
      'sellers',
      [SendAreaWaitingConfirmation],
      (mail: SendAreaWaitingConfirmation) => areaWaitingConfirmationSubscriptions(mail),
    ),
    // The reminders of unfinished applications (seller sign-up journey PR 4.1).
    useCaseProvider(RemindUnfinishedApplications, {
      ...REMINDER_READ_PORTS,
      reminderPolicy: true,
      accessReader: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SendApplicationReminderMail, {
      ...REMINDER_READ_PORTS,
      reminderPolicy: true,
      accessReader: true,
      stopTokens: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    useCaseProvider(SendApplicationReminder, {
      ...REMINDER_READ_PORTS,
      reminderPolicy: true,
      accessReader: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(StopApplicationReminders, {
      unitOfWork: true,
      reminders: true,
      stopTokens: true,
      clock: true,
    }),
    registerJobsFrom(
      'sellers',
      [RemindUnfinishedApplications],
      (remind: RemindUnfinishedApplications) => [remindUnfinishedApplicationsJob(remind)],
    ),
    registerSubscriptionsFrom(
      'sellers',
      [SendApplicationReminderMail],
      (mail: SendApplicationReminderMail) => applicationReminderMailSubscriptions(mail),
    ),
    useCaseProvider(FormDescriptorsRead, {
      addressFormats: true,
      zones: true,
      policy: true,
      registerPolicy: true,
    }),
    useCaseProvider(SellerSummariesSystem, {
      unitOfWork: true,
      files: true,
      storeProfiles: true,
      minimumOrderPolicy: true,
    }),
    // Slice 9, the may-sell contract and the allowed product types (design 7.1, 7.2).
    useCaseProvider(SellingEligibility, SELLING_ELIGIBILITY_PORTS),
    useCaseProvider(SellingEligibilitySystem, SELLING_ELIGIBILITY_PORTS),
    useCaseProvider(DraftingEligibilityOwn, DRAFTING_PORTS),
    useCaseProvider(RequestedBusinessActivitiesOwn, { unitOfWork: true, activityRequests: true }),
    useCaseProvider(AllowedProductTypes, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(AllowedProductTypesSystem, { unitOfWork: true, sellingFacts: true }),
    // The blog switch of a seller (blog package 1): the read pair and the admin's set.
    useCaseProvider(BlogAccess, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(BlogAccessSystem, { unitOfWork: true, sellingFacts: true }),
    // SEL-26, whether a seller may propose categories: the read pair and the admin's change.
    useCaseProvider(MayProposeCategories, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(MayProposeCategoriesSystem, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(ChangeCategoryProposalsUseCase, {
      unitOfWork: true,
      categoryProposalsSetting: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    // SEL-25, the per-seller AI switch: the read pair, the admin's change and the admin's read.
    useCaseProvider(AiAccess, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(AiAccessSystem, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(ChangeAiAccessUseCase, {
      unitOfWork: true,
      aiAccessSetting: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SendAiAccessNotice, {
      unitOfWork: true,
      aiAccessSetting: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    useCaseProvider(SendActivityRequestResultMail, {
      unitOfWork: true,
      activityChangeRequests: true,
      businessActivities: true,
      activityLabels: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    // Seller sign-up journey PR 0.1: the receipt of a submitted application.
    useCaseProvider(SendApplicationReceiptMail, {
      unitOfWork: true,
      revisions: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
      clock: true,
    }),
    // ADR-0071 decision 1.7: changes are needed, never which or why.
    useCaseProvider(SendChangesRequestedMail, {
      unitOfWork: true,
      files: true,
      revisions: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    // Tax section PR 1.2: the business register gives another answer than the seller.
    useCaseProvider(SendTaxDifferenceMail, {
      ...BUYING_GATE_PORTS,
      revisions: true,
      contacts: true,
      transport: true,
      mailTexts: true,
      mailPolicy: true,
    }),
    useCaseProvider(ViewAiAccessUseCase, { unitOfWork: true, aiAccessSetting: true }),
    // SEL-25, the Offer review flags (risk-based Offer approval slice 4): the read pair behind
    // `offerReviewFlagsOf`, the admin's read and the three changes.
    useCaseProvider(OfferReviewFlags, { unitOfWork: true, offerReviewFlags: true }),
    useCaseProvider(OfferReviewFlagsSystem, { unitOfWork: true, offerReviewFlags: true }),
    // The admin stop banner's count (slice 5), behind `offerReviewStoppedSellerCount`.
    useCaseProvider(OfferReviewStoppedSellers, { unitOfWork: true, offerReviewFlags: true }),
    useCaseProvider(ViewOfferReviewFlagsUseCase, { unitOfWork: true, offerReviewFlags: true }),
    useCaseProvider(ChangeOfferReviewTrustUseCase, OFFER_REVIEW_FLAG_CHANGE_PORTS),
    useCaseProvider(ChangeOfferReviewFullReviewUseCase, OFFER_REVIEW_FLAG_CHANGE_PORTS),
    useCaseProvider(ChangeOfferReviewStopUseCase, OFFER_REVIEW_FLAG_CHANGE_PORTS),
    // A seller's business activities (ADR-0040 decision 4): the admin's get and set, and the read
    // pair behind the facade's `sellerBusinessActivities`.
    useCaseProvider(SellerActivitiesGetUseCase, {
      activityRequests: true,
      unitOfWork: true,
      files: true,
      businessActivities: true,
    }),
    useCaseProvider(SellerActivitiesSetUseCase, {
      unitOfWork: true,
      businessActivities: true,
      activityDirectory: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    // Seller activity change requests (business activities v2 phase 3): the seller's read, ask and
    // withdraw, and the admin queue with its decisions, count and file.
    useCaseProvider(OwnActivityRequestsRead, {
      unitOfWork: true,
      activityChangeRequests: true,
      businessActivities: true,
    }),
    useCaseProvider(OwnActivityRequestCreate, ACTIVITY_REQUEST_SELLER_PORTS),
    useCaseProvider(OwnActivityRequestWithdraw, ACTIVITY_REQUEST_SELLER_PORTS),
    useCaseProvider(ActivityRequestApprove, ACTIVITY_REQUEST_DECIDE_PORTS),
    useCaseProvider(ActivityRequestTurnDown, ACTIVITY_REQUEST_DECIDE_PORTS),
    useCaseProvider(ActivityRequestsBulkDecide, ACTIVITY_REQUEST_DECIDE_PORTS),
    useCaseProvider(ActivityRequestsCount, { unitOfWork: true, activityChangeRequests: true }),
    ...[ActivityRequestsList, ActivityRequestsExport].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY,
        SELLER_BUSINESS_ACTIVITY_REPOSITORY,
        ADMIN_STORE_NAMES_READER,
        IDENTITY_FACADE,
        BUSINESS_ACTIVITY_LABELS,
        AUDIT_WRITER,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        activityChangeRequests: SellerActivityChangeRequestRepository,
        businessActivities: SellerBusinessActivityRepository,
        adminStoreNames: AdminStoreNamesReader,
        identity: IdentityFacade,
        activityLabels: BusinessActivityLabels,
        audit: AuditWriter,
        clock: Clock,
      ) =>
        new type(gate, {
          unitOfWork,
          activityChangeRequests,
          businessActivities,
          adminStoreNames,
          actors: changeActorSourceOf(identity),
          activityLabels,
          audit,
          sheetWriter: new ExceljsSheetWriter(),
          clock,
        }),
    })),
    // A seller's culture memberships (multi-culture package 2; ADR-0047 decision 3).
    useCaseProvider(ApplySignupCultures, {
      unitOfWork: true,
      files: true,
      sellerCultures: true,
      cultureDirectory: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(CultureApprovedMembers, { unitOfWork: true, sellerCultures: true }),
    useCaseProvider(CultureDemoteApprovals, {
      unitOfWork: true,
      sellerCultures: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(CultureDemoteApprovalsSystem, {
      unitOfWork: true,
      sellerCultures: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SellerApprovedCultures, { unitOfWork: true, sellerCultures: true }),
    useCaseProvider(SellerApprovedCulturesSystem, { unitOfWork: true, sellerCultures: true }),
    useCaseProvider(RecheckCultureCertificates, {
      unitOfWork: true,
      sellerCultures: true,
      cultureDirectory: true,
      certificateDirectory: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(RecheckCulturesOfIssuer, {
      unitOfWork: true,
      sellerCultures: true,
      cultureDirectory: true,
      certificateDirectory: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    // The one-time seed of the ServiceArea store from configuration (ADR-0060 decision 1).
    useCaseProvider(SeedServiceAreas, {
      unitOfWork: true,
      serviceAreaStore: true,
      serviceAreaSeeds: true,
      serviceAreaLock: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    // Sellers follow their postcode (ADR-0060 decision 7): the clear postcode of older files.
    useCaseProvider(FillOperatingPostcodes, {
      unitOfWork: true,
      areaStamps: true,
      cipher: true,
      addressFormats: true,
      areas: true,
      serviceAreaLock: true,
      serviceAreaStore: true,
    }),
    useCaseProvider(SeedSellerCultures, {
      unitOfWork: true,
      sellerCultures: true,
      accessReader: true,
      applySignup: true,
    }),
    useCaseProvider(SellerCulturesOwn, {
      unitOfWork: true,
      sellerCultures: true,
      cultureDirectory: true,
    }),
    useCaseProvider(SellerCulturesRequest, {
      unitOfWork: true,
      files: true,
      sellerCultures: true,
      cultureDirectory: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SellerCulturesAdminList, {
      unitOfWork: true,
      files: true,
      sellerCultures: true,
      cultureDirectory: true,
      certificateDirectory: true,
    }),
    useCaseProvider(SellerCultureDecide, {
      unitOfWork: true,
      files: true,
      sellerCultures: true,
      cultureDirectory: true,
      certificateDirectory: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SellerBusinessActivities, { unitOfWork: true, businessActivities: true }),
    useCaseProvider(SellerBusinessActivitiesSystem, {
      unitOfWork: true,
      businessActivities: true,
    }),
    useCaseProvider(SellerBusinessActivitiesReview, {
      unitOfWork: true,
      businessActivities: true,
    }),
    useCaseProvider(SellerActivityUsage, { unitOfWork: true, businessActivities: true }),
    useCaseProvider(SellerActivityMove, {
      unitOfWork: true,
      businessActivities: true,
      activityDirectory: true,
      audit: true,
      ids: true,
      clock: true,
    }),
    // Since when a seller has been approved, for promotions' new-seller rule: the read pair.
    useCaseProvider(ActiveSince, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(ActiveSinceSystem, { unitOfWork: true, sellingFacts: true }),
    useCaseProvider(SameBusiness, { unitOfWork: true, businessMatch: true }),
    useCaseProvider(SameOwner, { unitOfWork: true, revisions: true, sealer: true }),
    {
      provide: SELLERS_BUSINESS_MATCH_FACADE,
      inject: [SameBusiness, SameOwner],
      useFactory: (business: SameBusiness, owner: SameOwner): SellersBusinessMatchFacade => ({
        sameBusiness: (context, first, second) => business.execute(context, { first, second }),
        sameOwner: (context, first, second) => owner.execute(context, { first, second }),
      }),
    },
    // Diet and allergen plan, decision P2: the allergens handled on site, read by catalog.
    useCaseProvider(HandledAllergens, { unitOfWork: true, storeProfiles: true }),
    useCaseProvider(HandledAllergensSystem, { unitOfWork: true, storeProfiles: true }),
    useCaseProvider(ViewStoreHoursUseCase, STORE_SCHEDULE_PORTS),
    useCaseProvider(ViewBlogAccessUseCase, { unitOfWork: true, blogAccess: true }),
    useCaseProvider(BlogAccessSetUseCase, {
      unitOfWork: true,
      blogAccess: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    // The certification reviewer's read of one approved revision's names and addresses
    // (design 7.1, Hassan M4): audited per read.
    useCaseProvider(ReviewerBusinessDetailsRead, {
      unitOfWork: true,
      revisions: true,
      sealer: true,
      audit: true,
    }),
    // The real-time carrier's pickup of a paid seller order (SHP-02/03): audited per read.
    useCaseProvider(CarrierPickupRead, {
      unitOfWork: true,
      revisions: true,
      sealer: true,
      audit: true,
    }),
    // Who the seller is on its invoice (tax 3.1): audited per read.
    useCaseProvider(InvoiceIdentityRead, {
      unitOfWork: true,
      revisions: true,
      sealer: true,
      audit: true,
      identifierSchemes: true,
    }),
    // The same read under the admin who asked "Book another courier" (Fulfilment phase 6).
    useCaseProvider(RebookCarrierPickupRead, {
      unitOfWork: true,
      revisions: true,
      sealer: true,
      audit: true,
    }),
    // The pickup address for the buyer of a paid pickup order (seller panel upgrade 0.2): audited.
    useCaseProvider(BuyerPickupAddressRead, {
      unitOfWork: true,
      revisions: true,
      sealer: true,
      audit: true,
    }),
    // The pickup postcode the real-time carrier quotes from at checkout: a clear column, no audit.
    useCaseProvider(PickupPostcodes, { unitOfWork: true, revisions: true }),
    // The same read under the system actor (reporting's pickup region, through shipping).
    useCaseProvider(PickupPostcodesSystem, { unitOfWork: true, revisions: true }),
    // The seller's approved operating zone, for shipping's cut-off and windows: a clear column.
    useCaseProvider(OperatingZones, { unitOfWork: true, revisions: true }),
    // The same read under the system actor (ordering's acceptance deadline at payment).
    useCaseProvider(OperatingZonesSystem, { unitOfWork: true, revisions: true }),
    {
      provide: SELLER_AI_SWITCH,
      inject: [SELLERS_FACADE],
      useFactory: (facade: SellersFacade) => new FacadeSellerAiSwitch(facade),
    },
    registerAuditTargetNamer<[SellersFacade]>('sellers', [SELLERS_FACADE], sellerAuditNamer),
    {
      provide: SELLERS_FACADE,
      inject: [
        SellerSummaries,
        SellerSummariesSystem,
        SearchStoreNames,
        ListApprovedStoreNames,
        AdminSellerNames,
        SellerMapSellers,
        OpenSellerMapPostcode,
        MapSellerList,
        MapSellerExport,
        SellingEligibility,
        SellingEligibilitySystem,
        DraftingEligibilityOwn,
        RequestedBusinessActivitiesOwn,
        AllowedProductTypes,
        AllowedProductTypesSystem,
        SellerBusinessActivities,
        SellerBusinessActivitiesSystem,
        SellerBusinessActivitiesReview,
        SellerActivityUsage,
        SellerActivityMove,
        BlogAccess,
        BlogAccessSystem,
        MayProposeCategories,
        MayProposeCategoriesSystem,
        AiAccess,
        AiAccessSystem,
        OfferReviewFlags,
        OfferReviewFlagsSystem,
        OfferReviewStoppedSellers,
        ActiveSince,
        ActiveSinceSystem,
        HandledAllergens,
        HandledAllergensSystem,
        PhoneNotificationsOn,
        PhoneNotificationsOnSystem,
        ReviewerBusinessDetailsRead,
        PublishedStoreSellerId,
        PublishedStoreSlugs,
        PublishedStoreSlugsSystem,
        PublishedStoreCards,
        PublishedStoreDirectory,
        PublishedStoreRead,
        CarrierPickupRead,
        InvoiceIdentityRead,
        PayoutAccountReviewOpen,
        RebookCarrierPickupRead,
        BuyerPickupAddressRead,
        PickupPostcodes,
        PickupPostcodesSystem,
        OperatingZones,
        OperatingZonesSystem,
        StoreSchedules,
        StoreSchedulesSystem,
        SellingSpans,
        SellingSpansSystem,
        StoreBreaks,
        ApplySignupCultures,
        CultureApprovedMembers,
        SellerApprovedCultures,
        SellerApprovedCulturesSystem,
      ],
      useFactory: (
        sellerSummaries: SellerSummaries,
        sellerSummariesSystem: SellerSummariesSystem,
        searchStoreNames: SearchStoreNames,
        approvedStoreNames: ListApprovedStoreNames,
        adminSellerNames: AdminSellerNames,
        sellerMapSellers: SellerMapSellers,
        openSellerMapPostcode: OpenSellerMapPostcode,
        mapSellerList: MapSellerList,
        mapSellerExport: MapSellerExport,
        sellingEligibility: SellingEligibility,
        sellingEligibilitySystem: SellingEligibilitySystem,
        draftingEligibility: DraftingEligibilityOwn,
        requestedBusinessActivities: RequestedBusinessActivitiesOwn,
        allowedProductTypes: AllowedProductTypes,
        allowedProductTypesSystem: AllowedProductTypesSystem,
        sellerBusinessActivities: SellerBusinessActivities,
        sellerBusinessActivitiesSystem: SellerBusinessActivitiesSystem,
        sellerBusinessActivitiesReview: SellerBusinessActivitiesReview,
        sellerActivityUsage: SellerActivityUsage,
        sellerActivityMove: SellerActivityMove,
        blogAccess: BlogAccess,
        blogAccessSystem: BlogAccessSystem,
        mayProposeCategories: MayProposeCategories,
        mayProposeCategoriesSystem: MayProposeCategoriesSystem,
        aiAccess: AiAccess,
        aiAccessSystem: AiAccessSystem,
        offerReviewFlags: OfferReviewFlags,
        offerReviewFlagsSystem: OfferReviewFlagsSystem,
        offerReviewStoppedSellers: OfferReviewStoppedSellers,
        activeSince: ActiveSince,
        activeSinceSystem: ActiveSinceSystem,
        handledAllergens: HandledAllergens,
        handledAllergensSystem: HandledAllergensSystem,
        phoneNotificationsOn: PhoneNotificationsOn,
        phoneNotificationsOnSystem: PhoneNotificationsOnSystem,
        reviewerBusinessDetails: ReviewerBusinessDetailsRead,
        publishedStoreSellerId: PublishedStoreSellerId,
        publishedStoreSlugs: PublishedStoreSlugs,
        publishedStoreSlugsSystem: PublishedStoreSlugsSystem,
        publishedStoreCards: PublishedStoreCards,
        publishedStoreDirectory: PublishedStoreDirectory,
        publishedStoreRead: PublishedStoreRead,
        carrierPickup: CarrierPickupRead,
        invoiceIdentity: InvoiceIdentityRead,
        payoutAccountReviewOpen: PayoutAccountReviewOpen,
        rebookCarrierPickup: RebookCarrierPickupRead,
        buyerPickupAddress: BuyerPickupAddressRead,
        pickupPostcodes: PickupPostcodes,
        pickupPostcodesSystem: PickupPostcodesSystem,
        operatingZones: OperatingZones,
        operatingZonesSystem: OperatingZonesSystem,
        storeSchedules: StoreSchedules,
        storeSchedulesSystem: StoreSchedulesSystem,
        sellingSpans: SellingSpans,
        sellingSpansSystem: SellingSpansSystem,
        storeBreaks: StoreBreaks,
        applySignupCultures: ApplySignupCultures,
        cultureApprovedMembers: CultureApprovedMembers,
        sellerApprovedCultures: SellerApprovedCultures,
        sellerApprovedCulturesSystem: SellerApprovedCulturesSystem,
      ) =>
        new SellersFacadeImplementation({
          sellerSummaries,
          sellerSummariesSystem,
          searchStoreNames,
          approvedStoreNames,
          adminSellerNames,
          sellerMapSellers,
          openSellerMapPostcode,
          mapSellerList,
          mapSellerExport,
          sellingEligibility,
          sellingEligibilitySystem,
          draftingEligibility,
          requestedBusinessActivities,
          allowedProductTypes,
          allowedProductTypesSystem,
          sellerBusinessActivities,
          sellerBusinessActivitiesSystem,
          sellerBusinessActivitiesReview,
          sellerActivityUsage,
          sellerActivityMove,
          blogAccess,
          blogAccessSystem,
          mayProposeCategories,
          mayProposeCategoriesSystem,
          aiAccess,
          aiAccessSystem,
          offerReviewFlags,
          offerReviewFlagsSystem,
          offerReviewStoppedSellers,
          activeSince,
          activeSinceSystem,
          handledAllergens,
          handledAllergensSystem,
          phoneNotificationsOn,
          phoneNotificationsOnSystem,
          reviewerBusinessDetails,
          publishedStoreSellerId,
          publishedStoreSlugs,
          publishedStoreSlugsSystem,
          publishedStoreCards,
          publishedStoreDirectory,
          publishedStoreRead,
          carrierPickup,
          invoiceIdentity,
          payoutAccountReviewOpen,
          rebookCarrierPickup,
          buyerPickupAddress,
          pickupPostcodes,
          pickupPostcodesSystem,
          operatingZones,
          operatingZonesSystem,
          storeSchedules,
          storeSchedulesSystem,
          sellingSpans,
          sellingSpansSystem,
          storeBreaks,
          applySignupCultures,
          cultureApprovedMembers,
          sellerApprovedCultures,
          sellerApprovedCulturesSystem,
        }),
    },
    // The culture demotion port (ADR-0048 N2): a provider of its own, not a facade method, so only
    // catalog's adapter can reach it (dependency-cruiser).
    {
      provide: SELLERS_CULTURE_DEMOTE_PORT,
      inject: [CultureDemoteApprovals],
      useFactory: (demote: CultureDemoteApprovals): CultureDemotePort => ({
        cultureDemoteApprovals: (context, cultureId) => demote.execute(context, { cultureId }),
      }),
    },
    // The zone contract is a provider of its own (not a facade method) and is imported by
    // certification's application layer only (dependency-cruiser).
    {
      provide: APPROVED_SELLER_ZONES,
      inject: [ApprovedSellerZones, ApprovedSellerZonesSystem],
      useFactory: (
        approvedSellerZones: ApprovedSellerZones,
        approvedSellerZonesSystem: ApprovedSellerZonesSystem,
      ) =>
        new ApprovedSellerZonesReaderImplementation({
          approvedSellerZones,
          approvedSellerZonesSystem,
        }),
    },
    // Only tax's adapter may import this one (dependency-cruiser; ADR-0073 decision 2.1).
    {
      provide: SELLER_TAX_REGISTRATION,
      inject: [SellerTaxRegistration],
      useFactory: (registration: SellerTaxRegistration): SellerTaxRegistrationReader => ({
        taxRegistrationOf: (context, sellerIds, at) =>
          registration.execute(context, { sellerIds, at }),
      }),
    },
    // Only the payout adapter of commission-payouts may import this one (dependency-cruiser).
    {
      provide: SELLER_BUSINESS_RECHECK,
      inject: [BusinessRecheckQuery],
      useFactory: (rechecks: BusinessRecheckQuery): SellerBusinessRecheckReader => ({
        businessRechecksOf: (context, sellerIds) => rechecks.execute(context, { sellerIds }),
      }),
    },
    {
      provide: APPROVED_SELLERS,
      inject: [ApprovedSellersQuery],
      useFactory: (approved: ApprovedSellersQuery): ApprovedSellersReader => ({
        approvedSellers: (context, page) => approved.execute(context, page),
      }),
    },
    {
      provide: SELLER_SETUP_PROGRESS,
      inject: [SellerSetupProgressQuery],
      useFactory: (progress: SellerSetupProgressQuery): SellerSetupProgressReader => ({
        setupProgressOf: (context, sellerIds) => progress.execute(context, { sellerIds }),
      }),
    },
    useCaseProvider(PurgeExpired, { unitOfWork: true, counters: true, clock: true }),
    useCaseProvider(SweepOrphanStoreImageFiles, {
      unitOfWork: true,
      storeImages: true,
      objectStore: true,
      clock: true,
    }),
    // Seller health, nightly per seller zone (package 4): the feeds are bound by SellerHealthModule.
    useCaseProvider(SellerHealthQueueRead, {
      unitOfWork: true,
      healthStore: true,
      list: true,
      clock: true,
    }),
    // The "Needs a look" super list (list 16) and its export share one dependency object.
    ...[SellerHealthQueueQuery, SellerHealthQueueExport].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, PORT.unitOfWork, PORT.healthStore, PORT.list, PORT.clock],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: HealthQueueListDependencies['unitOfWork'],
        healthStore: HealthQueueListDependencies['healthStore'],
        list: HealthQueueListDependencies['list'],
        clock: HealthQueueListDependencies['clock'],
      ) =>
        new type(gate, {
          unitOfWork,
          healthStore,
          list,
          clock,
          sheetWriter: new ExceljsSheetWriter(),
        }),
    })),
    useCaseProvider(SellerHealthRead, {
      unitOfWork: true,
      files: true,
      healthStore: true,
      clock: true,
    }),
    useCaseProvider(RunSellerHealth, {
      unitOfWork: true,
      healthRoster: true,
      healthStore: true,
      healthSignals: true,
      healthPolicy: true,
      clock: true,
    }),
    useCaseProvider(RequestSellerHealthRecalculation, {
      unitOfWork: true,
      healthRoster: true,
      healthRequests: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(ReadOwnSellerHealth, {
      unitOfWork: true,
      healthRoster: true,
      healthStore: true,
      healthRequests: true,
      clock: true,
    }),
    useCaseProvider(RefreshOwnSellerHealth, {
      unitOfWork: true,
      healthRoster: true,
      healthRequests: true,
      ids: true,
      clock: true,
    }),
    useCaseProvider(RunSellerHealthRequests, {
      unitOfWork: true,
      healthRoster: true,
      healthRequests: true,
      healthStore: true,
      healthSignals: true,
      healthPolicy: true,
      clock: true,
    }),
    useCaseProvider(PurgeSellerHealth, {
      unitOfWork: true,
      healthStore: true,
      healthRequests: true,
      clock: true,
    }),
    useCaseProvider(PurgeAbandonedApplications, {
      unitOfWork: true,
      abandoned: true,
      retention: true,
      standings: true,
      draftWork: true,
      objectStore: true,
      taxEvidenceVault: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(SellerWasPurged, { unitOfWork: true, abandoned: true }),
    // For identity, through SellerPurgeMarkBindingModule only.
    useCaseProvider(PurgeMarkOfSeller, { unitOfWork: true, abandoned: true }),
    {
      provide: SELLER_PURGE_MARK,
      inject: [SellerWasPurged],
      useFactory: (mark: SellerWasPurged): SellerPurgeMark => ({
        wasPurged: async (context, sellerId) => {
          const answer = await mark.execute(context, { sellerId });
          if (!answer.ok) throw new Error(`sellers.wasPurged refused: ${answer.error.code}`);
          return answer.value;
        },
      }),
    },
    useCaseProvider(ErasePurgedSellerAccess, {
      unitOfWork: true,
      abandoned: true,
      accessEraser: true,
      listEraser: true,
      clock: true,
    }),
    useCaseProvider(ErasePurgedSellerAcceptances, {
      unitOfWork: true,
      abandoned: true,
      acceptances: true,
    }),
    registerJobsFrom(
      'sellers',
      [PurgeAbandonedApplications],
      (purge: PurgeAbandonedApplications) => [purgeAbandonedFilesJob(purge)],
    ),
    registerSubscriptionsFrom(
      'sellers',
      [ErasePurgedSellerAccess, ErasePurgedSellerAcceptances],
      (access: ErasePurgedSellerAccess, acceptances: ErasePurgedSellerAcceptances) =>
        sellerFilePurgedSubscriptions(access, acceptances),
    ),
    registerJobsFrom(
      'sellers',
      [
        BackfillSellerFiles,
        PurgeExpired,
        ReconcileDecisions,
        SweepOrphanStoreImageFiles,
        RunSellerHealth,
        RunSellerHealthRequests,
        PurgeSellerHealth,
        PurgeTaxEvidence,
        SweepBuyingGate,
        AskSellerTerms,
        FollowPayoutAccounts,
        RecheckRegisters,
        SeedSellerCultures,
        SeedServiceAreas,
        FillOperatingPostcodes,
      ],
      (
        backfill: BackfillSellerFiles,
        purge: PurgeExpired,
        reconcile: ReconcileDecisions,
        sweepFiles: SweepOrphanStoreImageFiles,
        health: RunSellerHealth,
        healthRequests: RunSellerHealthRequests,
        purgeHealth: PurgeSellerHealth,
        purgeTaxEvidence: PurgeTaxEvidence,
        sweepBuyingGate: SweepBuyingGate,
        askSellerTerms: AskSellerTerms,
        followPayoutAccounts: FollowPayoutAccounts,
        recheckRegisters: RecheckRegisters,
        seedCultures: SeedSellerCultures,
        seedAreas: SeedServiceAreas,
        fillPostcodes: FillOperatingPostcodes,
      ) => [
        backfillSellerFilesJob(backfill),
        purgeExpiredJob(purge),
        reconcileDecisionsJob(reconcile),
        sweepOrphanStoreImageFilesJob(sweepFiles),
        sellerHealthJob(health),
        sellerHealthRequestsJob(healthRequests),
        purgeSellerHealthJob(purgeHealth),
        purgeTaxEvidenceJob(purgeTaxEvidence),
        sweepBuyingGateJob(sweepBuyingGate),
        askSellerTermsJob(askSellerTerms),
        followPayoutAccountsJob(followPayoutAccounts),
        recheckRegistersJob(recheckRegisters),
        seedSellerCulturesJob(seedCultures),
        seedServiceAreasJob(seedAreas),
        fillOperatingPostcodesJob(fillPostcodes),
      ],
    ),
    registerSubscriptionsFrom(
      'sellers',
      [
        CreateSellerFile,
        AfterSubmission,
        CloseDecision,
        ApplySignupCultures,
        SendAiAccessNotice,
        SendActivityRequestResultMail,
        SendApplicationReceiptMail,
        SendChangesRequestedMail,
        SendTermsMail,
        SendPayoutAccountMail,
        SendTaxDifferenceMail,
      ],
      (
        createFile: CreateSellerFile,
        afterSubmission: AfterSubmission,
        closeDecision: CloseDecision,
        applySignupCultures: ApplySignupCultures,
        aiAccessNotice: SendAiAccessNotice,
        activityRequestMail: SendActivityRequestResultMail,
        applicationReceiptMail: SendApplicationReceiptMail,
        changesRequestedMail: SendChangesRequestedMail,
        termsMail: SendTermsMail,
        payoutAccountMail: SendPayoutAccountMail,
        taxDifferenceMail: SendTaxDifferenceMail,
      ) => [
        ...sellerFileSubscriptions(createFile, afterSubmission, applySignupCultures),
        ...decisionSubscriptions(closeDecision),
        ...aiAccessNoticeSubscriptions(aiAccessNotice),
        ...activityRequestMailSubscriptions(activityRequestMail),
        ...applicationReceiptMailSubscriptions(applicationReceiptMail),
        ...changesRequestedMailSubscriptions(changesRequestedMail),
        ...termsMailSubscriptions(termsMail),
        ...payoutAccountMailSubscriptions(payoutAccountMail),
        ...taxDifferenceMailSubscriptions(taxDifferenceMail),
      ],
    ),
  ],
  // STORE_TEXT_CLAIM_CHECK, BUSINESS_ACTIVITY_DIRECTORY, CULTURE_DIRECTORY,
  // SELLER_CERTIFICATE_DIRECTORY and STORE_CERTIFICATE_LABELS: SellerStoreProfileModule binds them.
  // SELLER_HEALTH_SIGNALS: SellerHealthModule binds the three feeds to it at start.
  // STORE_OPEN_ORDERS and LATER_ORDER_METHODS: SellerStoreStatusModule binds ordering and shipping
  // to them at start. SELLER_PLACED_ORDERS: SellerTaxRegistrationModule binds ordering to it.
  // SELLER_DRAFT_WORK: SellerDraftWorkModule binds catalog and pricing to it.
  exports: [
    SELLERS_WORK_QUEUE_FACADE,
    SELLERS_BUSINESS_IDENTIFIER_CHECK,
    SELLERS_BUSINESS_MATCH_FACADE,
    SELLERS_FACADE,
    SELLER_PLACED_ORDERS,
    // Bound to commission-payouts by SellerOwnRatesModule.
    OWN_COMMISSION_RATES,
    // Bound to tax by SellerTaxTopicsModule.
    UNREGISTERED_SELLERS_TOPIC,
    SELLER_DRAFT_WORK,
    SELLER_PURGE_MARK,
    PurgeMarkOfSeller,
    // platform/ai's seller-switch port (ADR-0019 decision 7), bound by AiModule.register.
    SELLER_AI_SWITCH,
    APPROVED_SELLER_ZONES,
    SELLER_TAX_REGISTRATION,
    SELLER_BUSINESS_RECHECK,
    APPROVED_SELLERS,
    SELLER_SETUP_PROGRESS,
    STORE_TEXT_CLAIM_CHECK,
    BUSINESS_ACTIVITY_DIRECTORY,
    CULTURE_DIRECTORY,
    SELLER_CERTIFICATE_DIRECTORY,
    STORE_CERTIFICATE_LABELS,
    SELLER_HEALTH_SIGNALS,
    // Bound to payments and ordering by SellerPayoutAccountModule.
    PAYOUT_ACCOUNT_FACTS,
    STORE_OPEN_ORDERS,
    LATER_ORDER_METHODS,
    SELLERS_CULTURE_DEMOTE_PORT,
    // The handlers of certification's certificate ends and catalog's approvals-invalidated event
    // (package 3a): SellerStoreProfileModule registers the subscriptions, since certification and
    // catalog import sellers and their events cannot be imported here without a file cycle.
    RecheckCultureCertificates,
    RecheckCulturesOfIssuer,
    CultureDemoteApprovalsSystem,
  ],
})
export class SellersModule {}
