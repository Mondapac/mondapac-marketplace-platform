import { MAIL_COMPANY_DETAILS } from '../../platform/mail/layout/company-details';
import { SettingsMailCompanyDetails } from './application/mail-company-details-reader';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import { SETTINGS_ADMIN_NAMES, type AdminNames } from './application/ports/admin-names';
import { ChangeOfferReviewEmergencyStop } from './application/use-cases/change-offer-review-emergency-stop.use-case';
import { ViewOfferReviewEmergencyStop } from './application/use-cases/view-offer-review-emergency-stop.use-case';
import { FacadeAdminNames } from './infrastructure/facade-admin-names';
import { Logger, Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { SETTINGS_STEP_UP_ACTIONS } from './contracts/step-up';
import { CLOCK } from '../../platform/clock/clock.module';
import { ListsModule, registerLists } from '../lists';
import { SETTINGS_LISTS } from './application/content-list-definitions';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { MARKET_SETTING_REPOSITORY } from './application/ports/market-setting.repository';
import type { SettingsDependencies } from './application/settings-dependencies';
import { SETTING_SUBJECT_KIND, SETTINGS_REVIEW_AREA } from './application/settings-flow';
import { SettingsReverter } from './application/settings-reverter';
import { createSystemChangeRegistrar, SYSTEM_REQUEST_RECORDER } from '../system-requests';
import { ChangeAiSetting } from './application/use-cases/change-ai-setting.use-case';
import { ChangeAiGatewayEmergencyStop } from './application/use-cases/change-ai-gateway-emergency-stop.use-case';
import { ChangeAiModels } from './application/use-cases/change-ai-models.use-case';
import { ChangeAiInHouse } from './application/use-cases/change-ai-in-house.use-case';
import { ViewAiInHouse } from './application/use-cases/view-ai-in-house.use-case';
import { ChangeAiCapabilities } from './application/use-cases/change-ai-capabilities.use-case';
import { RevertAiGatewaySetting } from './application/use-cases/revert-ai-gateway-setting.use-case';
import { RevertAiModelsSetting } from './application/use-cases/revert-ai-models-setting.use-case';
import { ViewAiGatewayHistory } from './application/use-cases/view-ai-gateway-history.use-case';
import { ViewAiModelsHistory } from './application/use-cases/view-ai-models-history.use-case';
import { ViewAiModels } from './application/use-cases/view-ai-models.use-case';
import { AiModelChoices, type RouteKind } from '../../platform/ai/model-choices';
import { AiEvaluationControl } from '../../platform/ai/evaluations/evaluation-control';
import { AiModelUsage } from '../../platform/ai/usage/ai-model-usage';
import { InHouseRollbackStatusRead } from '../../platform/ai/own-model/in-house-rollback-status';
import { CancelAiEvaluation } from './application/use-cases/cancel-ai-evaluation.use-case';
import { EstimateAiEvaluation } from './application/use-cases/estimate-ai-evaluation.use-case';
import { RunAiEvaluation } from './application/use-cases/run-ai-evaluation.use-case';
import { RunAiPlayground } from './application/use-cases/run-ai-playground.use-case';
import { ViewAiEvaluation } from './application/use-cases/view-ai-evaluation.use-case';
import { ViewAiEvaluations } from './application/use-cases/view-ai-evaluations.use-case';
import { ViewAiPlaygroundSamples } from './application/use-cases/view-ai-playground-samples.use-case';
import { ViewAiModelUsage } from './application/use-cases/view-ai-model-usage.use-case';
import { ChangeAiGatewayLimits } from './application/use-cases/change-ai-gateway-limits.use-case';
import { ViewAiGatewaySettings } from './application/use-cases/view-ai-gateway-settings.use-case';
import { SettingsAiGatewayControls } from './application/ai-gateway-controls-reader';
import {
  AI_GATEWAY_CONTROLS,
  AI_IN_HOUSE_ROLLBACK_NOTICES,
  type AiGatewayControls,
} from '../../platform/ai/gateway-controls';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { SettingsAiInHouseRollbackNotices } from './application/ai-in-house-rollback-notices';
import { SETTINGS_EVENTS } from './domain/events';
import { ReadAiDescriptionWriter } from './application/use-cases/read-ai-description-writer.use-case';
import { ReadCartMode } from './application/use-cases/read-cart-mode.use-case';
import { ReadOfferQueueBacklogLimits } from './application/use-cases/read-offer-queue-backlog-limits.use-case';
import { ChangeMonthlyRevenueTargetSetting } from './application/use-cases/change-monthly-revenue-target-setting.use-case';
import { ReadMonthlyRevenueTarget } from './application/use-cases/read-monthly-revenue-target.use-case';
import { ViewMonthlyRevenueTargetSetting } from './application/use-cases/view-monthly-revenue-target-setting.use-case';
import { LiveBusinessRegisterSwitch } from '../../platform/market-config/business-register-switch';
import { FollowedBusinessRegisterSwitch } from './application/business-register-switch';
import { LiveCourierSwitches } from '../../platform/market-config/courier-switches';
import { FollowedCourierSwitches } from './application/courier-switches';
import { ChangeCourierSwitches } from './application/use-cases/change-courier-switches.use-case';
import { ViewCourierSwitches } from './application/use-cases/view-courier-switches.use-case';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { SELLER_SIGN_UP_SWITCH_SOURCE } from '../../platform/market-config/seller-sign-up-switch';
import { ViewAiSettings } from './application/use-cases/view-ai-settings.use-case';
import { ChangeOfferReviewSettings } from './application/use-cases/change-offer-review-settings.use-case';
import { ViewOfferReviewSettings } from './application/use-cases/view-offer-review-settings.use-case';
import { ReadOfferReviewPolicy } from './application/use-cases/read-offer-review-policy.use-case';
import { ChangeCartModeSetting } from './application/use-cases/change-cart-mode-setting.use-case';
import { ChangeListPagingSetting } from './application/use-cases/change-list-paging-setting.use-case';
import { ReadListPaging } from './application/use-cases/read-list-paging.use-case';
import { ViewCartModeSetting } from './application/use-cases/view-cart-mode-setting.use-case';
import { ViewListPagingSetting } from './application/use-cases/view-list-paging-setting.use-case';
import { SETTINGS_AUDIT_ACTIONS, SETTINGS_FACADE, SETTINGS_PERMISSIONS } from './contracts';
import { SettingsFacadeImplementation } from './presentation/settings.facade';
import { ViewOrderAcceptanceSettings } from './application/use-cases/view-order-acceptance-settings.use-case';
import { ChangeOrderAcceptanceSettings } from './application/use-cases/change-order-acceptance-settings.use-case';
import { ReadOrderAcceptance } from './application/use-cases/read-order-acceptance.use-case';
import { ReadSellerRemindersSystem } from './application/use-cases/read-seller-reminders-system.use-case';
import { ReadSellerAnswerDays } from './application/use-cases/read-seller-answer-days.use-case';
import { ReadStoreHoursLimits } from './application/use-cases/read-store-hours-limits.use-case';
import {
  SettingsSellerSignUpSwitch,
  sellerSignUpPageOf,
  type AnswerDaysAtStart,
  type SignUpOpenAtStart,
} from './application/seller-sign-up-switch';
import { storeHoursDefaultOf } from './application/store-hours-defaults';
import { ReadPublicOrderAcceptance } from './application/use-cases/read-public-order-acceptance.use-case';
import { ViewAgentsSettings } from './application/use-cases/view-agents-settings.use-case';
import { ChangeAgentsSettings } from './application/use-cases/change-agents-settings.use-case';
import { ReadAgentsSettings } from './application/use-cases/read-agents-settings.use-case';
import { ReadAgentsSettingsSystem } from './application/use-cases/read-agents-settings-system.use-case';
import { ViewSocialMediaSettings } from './application/use-cases/view-social-media-settings.use-case';
import { ChangeSocialMediaSettings } from './application/use-cases/change-social-media-settings.use-case';
import { ViewBusinessDetails } from './application/use-cases/view-business-details.use-case';
import { ChangeBusinessDetails } from './application/use-cases/change-business-details.use-case';
import { ViewSellerSignUpSetting } from './application/use-cases/view-seller-sign-up-setting.use-case';
import { ChangeSellerSignUpSetting } from './application/use-cases/change-seller-sign-up-setting.use-case';
import { ViewStorefrontListingSettings } from './application/use-cases/view-storefront-listing-settings.use-case';
import { ChangeStorefrontListingSettings } from './application/use-cases/change-storefront-listing-settings.use-case';
import { ViewTaxSettings } from './application/use-cases/view-tax-settings.use-case';
import { ChangeTaxSettings } from './application/use-cases/change-tax-settings.use-case';
import { ProposeTaxSetting } from './application/use-cases/propose-tax-setting.use-case';
import { ApproveTaxProposal } from './application/use-cases/approve-tax-proposal.use-case';
import { WithdrawTaxProposal } from './application/use-cases/withdraw-tax-proposal.use-case';
import { ReadTaxDifferenceDays } from './application/use-cases/read-tax-difference-days.use-case';
import { ReadTaxDifferenceDaysSystem } from './application/use-cases/read-tax-difference-days-system.use-case';
import { ReadTaxReportPeriod } from './application/use-cases/read-tax-report-period.use-case';
import { ReadTaxSecondAdmin } from './application/use-cases/read-tax-second-admin.use-case';
import type { TaxMarketFacts } from './application/tax-settings';
import {
  LAW_RULE_REPOSITORY,
  type LawRuleRepository,
} from './application/ports/law-rule.repository';
import { lawRuleMarketOf } from './infrastructure/law-rule-market';
import { ViewLawRules } from './application/use-cases/view-law-rules.use-case';
import { PreviewLawRuleChange } from './application/use-cases/preview-law-rule-change.use-case';
import { ScheduleLawRuleChange } from './application/use-cases/schedule-law-rule-change.use-case';
import { CancelLawRuleChange } from './application/use-cases/cancel-law-rule-change.use-case';
import { ReadInvoiceIssuer } from './application/use-cases/read-invoice-issuer.use-case';
import { ReadLawRule } from './application/use-cases/read-law-rule.use-case';
import { ReadLawRuleSystem } from './application/use-cases/read-law-rule-system.use-case';
import { ReadLawRuleTimeline } from './application/use-cases/read-law-rule-timeline.use-case';
import { ProposeLawRuleChange } from './application/use-cases/propose-law-rule-change.use-case';
import { ApproveLawRuleProposal } from './application/use-cases/approve-law-rule-proposal.use-case';
import { WithdrawLawRuleProposal } from './application/use-cases/withdraw-law-rule-proposal.use-case';
import {
  LAW_RULE_PROPOSAL_REPOSITORY,
  type LawRuleProposalRepository,
} from './application/ports/law-rule-proposal.repository';
import { DecideLawRuleHold } from './application/use-cases/decide-law-rule-hold.use-case';
import { ReadRetentionRule } from './application/use-cases/read-retention-rule.use-case';
import { SettingsRetentionPeriods } from './infrastructure/settings-retention-periods';
import {
  RETENTION_PERIODS_SOURCE,
  RetentionCounters,
} from '../../platform/retention/retention-periods';
import { AdminLawRulesController } from './presentation/law-rules.controller';
import { SECOND_ADMINS, type SecondAdmins } from './application/ports/second-admins';
import {
  TAX_SETTING_PROPOSAL_REPOSITORY,
  type TaxSettingProposalRepository,
} from './application/ports/tax-setting-proposal.repository';
import { FacadeSecondAdmins } from './infrastructure/facade-second-admins';
import { AdminTaxSettingsController } from './presentation/tax-settings.controller';
import { ViewFoodDataSettings } from './application/use-cases/view-food-data-settings.use-case';
import { ChangeFoodDataSettings } from './application/use-cases/change-food-data-settings.use-case';
import { ReadFoodDataSettings } from './application/use-cases/read-food-data-settings.use-case';
import { ReadFoodDataSettingsSystem } from './application/use-cases/read-food-data-settings-system.use-case';
import { ViewSignInMethods } from './application/use-cases/view-sign-in-methods.use-case';
import { ChangeSignInMethods } from './application/use-cases/change-sign-in-methods.use-case';
import {
  ReadSignInMethods,
  signInMethodsNow,
} from './application/use-cases/read-sign-in-methods.use-case';
import { FacadeSignInReadiness } from './infrastructure/facade-sign-in-readiness';
import { ViewOrderAlertsSettings } from './application/use-cases/view-order-alerts-settings.use-case';
import { ChangeOrderAlertsSettings } from './application/use-cases/change-order-alerts-settings.use-case';
import { ReadOrderAlerts } from './application/use-cases/read-order-alerts.use-case';
import { ReadOrderAlertsSystem } from './application/use-cases/read-order-alerts-system.use-case';
import { ViewAdminAlertsSettings } from './application/use-cases/view-admin-alerts-settings.use-case';
import { ChangeAdminAlertsSettings } from './application/use-cases/change-admin-alerts-settings.use-case';
import { ReadAdminAlerts } from './application/use-cases/read-admin-alerts.use-case';
import { ViewOrderAlertsHistory } from './application/use-cases/view-order-alerts-history.use-case';
import { ViewAdminAlertsHistory } from './application/use-cases/view-admin-alerts-history.use-case';
import { ReadPublicStorefrontListing } from './application/use-cases/read-public-storefront-listing.use-case';
import { ReadPublicFooterDetails } from './application/use-cases/read-public-footer-details.use-case';
import { ViewReviewsSettings } from './application/use-cases/view-reviews-settings.use-case';
import { ChangeReviewsSettings } from './application/use-cases/change-reviews-settings.use-case';
import { ChangeReviewsEmergencyStop } from './application/use-cases/change-reviews-emergency-stop.use-case';
import { ReadReviewsSettings } from './application/use-cases/read-reviews-settings.use-case';
import { ReadReviewsSettingsSystem } from './application/use-cases/read-reviews-settings-system.use-case';
import { reviewsDefaultOf } from './application/reviews-defaults';
import { ViewReviewsHistory } from './application/use-cases/view-reviews-history.use-case';
import { ViewReviewsBlockedWords } from './application/use-cases/view-reviews-blocked-words.use-case';
import { AddReviewsBlockedWords } from './application/use-cases/add-reviews-blocked-words.use-case';
import { RemoveReviewsBlockedWord } from './application/use-cases/remove-reviews-blocked-word.use-case';
import { ReadReviewsBlockedWords } from './application/use-cases/read-reviews-blocked-words.use-case';
import { BLOCKED_WORD_REPOSITORY } from './application/ports/blocked-word.repository';
import { BLOCKED_WORD_TERMS, type BlockedWordTerms } from './application/ports/blocked-word-terms';
import type { BlockedWordsDependencies } from './application/reviews-blocked-words';
import { AddContentBlockedWords } from './application/use-cases/add-content-blocked-words.use-case';
import { ChangeBlockedWordCategory } from './application/use-cases/change-blocked-word-category.use-case';
import { CountContentBlockedWords } from './application/use-cases/count-content-blocked-words.use-case';
import { ExportContentBlockedWords } from './application/use-cases/export-content-blocked-words.use-case';
import { ImportContentBlockedWords } from './application/use-cases/import-content-blocked-words.use-case';
import { ListContentBlockedWords } from './application/use-cases/list-content-blocked-words.use-case';
import { MakeBlockedWordCategory } from './application/use-cases/make-blocked-word-category.use-case';
import { MoveContentBlockedWords } from './application/use-cases/move-content-blocked-words.use-case';
import { RemoveContentBlockedWords } from './application/use-cases/remove-content-blocked-words.use-case';
import { ScanBlockedContent } from './application/use-cases/scan-blocked-content.use-case';
import { BlockedContentScanSources } from '../../platform/content-filter/blocked-content-scan';
import { ContentFilter } from '../../platform/content-filter/content-filter';
import { TestBlockedText } from './application/use-cases/test-blocked-text.use-case';
import { ViewBlockedWordCategories } from './application/use-cases/view-blocked-word-categories.use-case';
import type { ContentWordsDependencies } from './application/content-blocked-words';
import { AdminBlockedWordsController } from './presentation/content-blocked-words.controller';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { xlsxParser } from '../../platform/xlsx-import/isolated-xlsx-parser';
import { SeedBlockedWords } from './application/use-cases/seed-blocked-words.use-case';
import { ApplyConnectionDraft } from './application/use-cases/apply-connection-draft.use-case';
import type { ConnectionSwitch } from './application/connections';
import { ConfirmConnectionAccount } from './application/use-cases/confirm-connection-account.use-case';
import { DraftConnection } from './application/use-cases/draft-connection.use-case';
import { EraseExpiredConnections } from './application/use-cases/erase-expired-connections.use-case';
import { MarkConnectionLeaked } from './application/use-cases/mark-connection-leaked.use-case';
import { RemoveConnection } from './application/use-cases/remove-connection.use-case';
import { RestoreConnection } from './application/use-cases/restore-connection.use-case';
import { TestConnection } from './application/use-cases/test-connection.use-case';
import {
  CONNECTION_TEST_LIMIT,
  type ConnectionTestLimit,
} from './application/ports/connection-test-limit';
import { connectionSwitches } from './infrastructure/connection-switches';
import { SubjectConnectionTestLimit } from './infrastructure/subject-connection-test-limit';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import type { AppConfig } from '../../platform/config/app-config';
import { APP_CONFIG } from '../../platform/config/config.module';
import { ConnectionTester } from '../../platform/connections/connection-check';
import { ViewConnectionHistory } from './application/use-cases/view-connection-history.use-case';
import { ViewConnections } from './application/use-cases/view-connections.use-case';
import { AdminConnectionsController } from './presentation/connections.controller';
import { eraseExpiredConnectionsJob } from './presentation/jobs/erase-expired-connections.job';
import { ConnectionCatalogue } from '../../platform/connections/connection-service';
import {
  CONNECTION_STORE,
  type ConnectionStore,
} from '../../platform/connections/connection-store';
import { ConnectionVault } from '../../platform/connections/connection-vault';
import { ViewMailSending } from './application/use-cases/view-mail-sending.use-case';
import { ChangeMailSending } from './application/use-cases/change-mail-sending.use-case';
import { FollowedMailSendingSwitch, MAIL_SENDING_CONNECTION } from './application/mail-sending';
import { AdminEmailSendingController } from './presentation/email-sending.controller';
import { LiveMailSendingSwitch } from '../../platform/mail/live-mail-sending-switch';
import { LiveConnections } from '../../platform/connections/live-connections';
import { seedBlockedWordsJob } from './presentation/jobs/seed-blocked-words.job';
import { CachedBlockedWords } from './infrastructure/cached-blocked-words';
import { LiveBlockedWords } from '../../platform/content-filter/live-blocked-words';
import { HostedMarketContexts } from '../../platform/languages/hosted-market-contexts';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { settingsProviders } from './infrastructure/settings-providers';
import type { CallContext, IdGenerator, MarketId } from '@mondapac/shared-kernel';
import {
  AdminSettingsController,
  PublicSettingsController,
  SellerSettingsController,
} from './presentation/settings.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: SettingsDependencies) => U;

/** `sellers.reviewAnswer.days` of the Market's config. */
const answerDaysAtStart =
  (markets: MarketRegistry): AnswerDaysAtStart =>
  (market) =>
    markets.get(market.marketId).sellers?.reviewAnswer.days;

/** `identity.sellerSignUp.open` of the Market's config; a Market without it starts closed. */
const signUpOpenAtStart =
  (markets: MarketRegistry): SignUpOpenAtStart =>
  (market) =>
    markets.get(market.marketId).identity.sellerSignUp?.open === true;

/** What the Tax settings page shows from the Market's config. */
const taxFactsOf = (markets: MarketRegistry, marketId: MarketId): TaxMarketFacts => {
  const { defaultCurrency: currency } = markets.get(marketId);
  return {
    currency,
    yearStartMonth: lawRuleMarketOf(markets, marketId).starting['tax-year']?.startMonth ?? null,
  };
};

const PORTS: readonly [keyof SettingsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['settings', MARKET_SETTING_REPOSITORY],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['review', SYSTEM_REQUEST_RECORDER],
  ['stepUp', STEP_UP_CONSUMER],
];

/** The reverter of a Market setting change, registered with System requests below. */
const SETTINGS_REVERTER = Symbol('SETTINGS_REVERTER');
/** This module's own registrar for System requests (never exported from the barrel). */
const SETTINGS_SYSTEM_CHANGES = createSystemChangeRegistrar('settings');

const dependenciesOf = (values: readonly unknown[]): SettingsDependencies =>
  Object.fromEntries(
    PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as SettingsDependencies;

/** Every settings use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, dependenciesOf(values)),
  };
}

/**
 * Settings (admin-editable Market settings, ADR-0026 and ADR-0042): one shared store with a
 * version, an insert-only history and an audit row per change, in the `settings` schema. List
 * paging is its first setting, Cart mode its second, the AI description writer's switch the
 * next (its tier setting went in AI Gateway G4d1), the Offer review policy (risk-based Offer approval) the next six, the monthly revenue target (an amount) the one after, and the AI Gateway's emergency stop, caps and model lists (G4, read by `platform/ai` through its `AI_GATEWAY_CONTROLS` port). The settings other modules already keep are not moved here. A change opens a
 * review in Admin Inbox › System requests (area marketplace) when the Market reviews that area,
 * and a rejected or withdrawn one is restored by the registered reverter.
 */
@Module({
  imports: [IdentityModule, ListsModule],
  controllers: [
    AdminSettingsController,
    AdminTaxSettingsController,
    AdminConnectionsController,
    AdminLawRulesController,
    AdminEmailSendingController,
    AdminBlockedWordsController,
    SellerSettingsController,
    PublicSettingsController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('settings'),
    registerAuditActions('settings', SETTINGS_AUDIT_ACTIONS),
    registerPermissions('settings', SETTINGS_PERMISSIONS),
    registerStepUpActions('settings', SETTINGS_STEP_UP_ACTIONS),
    registerLists('settings', SETTINGS_LISTS),
    ...settingsProviders,
    ...[
      ViewListPagingSetting,
      ChangeListPagingSetting,
      ReadListPaging,
      ViewCartModeSetting,
      ChangeCartModeSetting,
      ViewAiSettings,
      ChangeAiSetting,
      ViewAiGatewaySettings,
      ChangeAiGatewayLimits,
      ChangeAiGatewayEmergencyStop,
      ChangeAiCapabilities,
      RevertAiGatewaySetting,
      ViewOfferReviewSettings,
      ChangeOfferReviewSettings,
      ChangeOfferReviewEmergencyStop,
      ReadOfferReviewPolicy,
      ReadAiDescriptionWriter,
      ReadCartMode,
      ReadOfferQueueBacklogLimits,
      ReadOrderAcceptance,
      ReadPublicOrderAcceptance,
      ViewAgentsSettings,
      ChangeAgentsSettings,
      ReadAgentsSettings,
      ReadAgentsSettingsSystem,
      ViewSocialMediaSettings,
      ChangeSocialMediaSettings,
      ViewBusinessDetails,
      ChangeBusinessDetails,
      ReadPublicFooterDetails,
      ViewStorefrontListingSettings,
      ChangeStorefrontListingSettings,
      ReadPublicStorefrontListing,
      ViewOrderAlertsSettings,
      ChangeOrderAlertsSettings,
      ReadOrderAlerts,
      ReadOrderAlertsSystem,
      ReadSellerRemindersSystem,
      ViewAdminAlertsSettings,
      ChangeAdminAlertsSettings,
      ReadAdminAlerts,
      ViewFoodDataSettings,
      ChangeFoodDataSettings,
      ReadFoodDataSettings,
      ReadFoodDataSettingsSystem,
      ChangeSignInMethods,
      ReadSignInMethods,
      ViewMonthlyRevenueTargetSetting,
      ReadMonthlyRevenueTarget,
      ChangeReviewsEmergencyStop,
      ReadReviewsSettings,
      ReadReviewsSettingsSystem,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    {
      provide: ChangeMonthlyRevenueTargetSetting,
      inject: [USE_CASE_GATE, MarketRegistry, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, markets: MarketRegistry, ...values: unknown[]) =>
        new ChangeMonthlyRevenueTargetSetting(gate, dependenciesOf(values), {
          currencyOf: (market) => markets.get(market.marketId).defaultCurrency,
        }),
    },
    // The Reviews page (reviews v2 phase 0): a setting with no row is the Market's config value.
    ...[ViewReviewsSettings, ChangeReviewsSettings].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, MarketRegistry, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, markets: MarketRegistry, ...values: unknown[]) =>
        new type(gate, dependenciesOf(values), (context) =>
          reviewsDefaultOf(markets.get(context.market.marketId).reviews),
        ),
    })),
    // The Seller sign-up page: with no row the Market's config value, closed when it has none.
    {
      provide: FollowedBusinessRegisterSwitch,
      inject: [
        UNIT_OF_WORK,
        MARKET_SETTING_REPOSITORY,
        LiveBusinessRegisterSwitch,
        HostedMarketContexts,
      ],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
        live: LiveBusinessRegisterSwitch,
        hosted: HostedMarketContexts,
      ) =>
        new FollowedBusinessRegisterSwitch(
          { unitOfWork, settings },
          live,
          hosted,
          new Logger(FollowedBusinessRegisterSwitch.name),
        ),
    },
    ...[ViewSellerSignUpSetting, ChangeSellerSignUpSetting].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        MarketRegistry,
        LiveBusinessRegisterSwitch,
        FollowedBusinessRegisterSwitch,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        markets: MarketRegistry,
        register: LiveBusinessRegisterSwitch,
        followed: FollowedBusinessRegisterSwitch,
        ...values: unknown[]
      ) =>
        new type(
          gate,
          dependenciesOf(values),
          sellerSignUpPageOf(
            signUpOpenAtStart(markets),
            answerDaysAtStart(markets),
            ({ marketId }) => register.atStart(marketId),
          ),
          (market) => followed.follow(market),
        ),
    })),
    // The couriers' switches: with no row what the Market's config says.
    {
      provide: FollowedCourierSwitches,
      inject: [UNIT_OF_WORK, MARKET_SETTING_REPOSITORY, LiveCourierSwitches, HostedMarketContexts],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
        live: LiveCourierSwitches,
        hosted: HostedMarketContexts,
      ) =>
        new FollowedCourierSwitches(
          { unitOfWork, settings },
          live,
          hosted,
          new Logger(FollowedCourierSwitches.name),
        ),
    },
    ...[ViewCourierSwitches, ChangeCourierSwitches].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        LiveCourierSwitches,
        FollowedCourierSwitches,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        live: LiveCourierSwitches,
        followed: FollowedCourierSwitches,
        ...values: unknown[]
      ) => new type(gate, dependenciesOf(values), live, (market) => followed.follow(market)),
    })),
    // The Tax settings page (tax section PR 1.1) and what the owners of a sensitive tax change ask.
    {
      provide: SECOND_ADMINS,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade): SecondAdmins => new FacadeSecondAdmins(identity),
    },
    ...[
      ViewTaxSettings,
      ChangeTaxSettings,
      ProposeTaxSetting,
      ApproveTaxProposal,
      WithdrawTaxProposal,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        MarketRegistry,
        TAX_SETTING_PROPOSAL_REPOSITORY,
        LAW_RULE_REPOSITORY,
        SECOND_ADMINS,
        SETTINGS_ADMIN_NAMES,
        ID_GENERATOR,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        markets: MarketRegistry,
        proposals: TaxSettingProposalRepository,
        rules: LawRuleRepository,
        secondAdmins: SecondAdmins,
        names: AdminNames,
        ids: IdGenerator,
        ...values: unknown[]
      ) =>
        new type(gate, {
          settings: dependenciesOf(values),
          proposals,
          rules,
          secondAdmins,
          names,
          ids,
          factsOf: ({ market }) => taxFactsOf(markets, market.marketId),
        }),
    })),
    // The law and tax rules (ADR-0076) and what the modules that apply them read.
    ...[
      ViewLawRules,
      PreviewLawRuleChange,
      ScheduleLawRuleChange,
      CancelLawRuleChange,
      DecideLawRuleHold,
      ProposeLawRuleChange,
      ApproveLawRuleProposal,
      WithdrawLawRuleProposal,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        MarketRegistry,
        LAW_RULE_REPOSITORY,
        LAW_RULE_PROPOSAL_REPOSITORY,
        SECOND_ADMINS,
        SETTINGS_ADMIN_NAMES,
        OUTBOX_WRITER,
        ID_GENERATOR,
        RetentionCounters,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        markets: MarketRegistry,
        rules: LawRuleRepository,
        proposals: LawRuleProposalRepository,
        secondAdmins: SecondAdmins,
        names: AdminNames,
        outbox: OutboxWriter,
        ids: IdGenerator,
        counters: RetentionCounters,
        ...values: unknown[]
      ) =>
        new type(gate, {
          settings: dependenciesOf(values),
          rules,
          proposals,
          secondAdmins,
          names,
          outbox,
          ids,
          counters,
          marketOf: ({ market }) => lawRuleMarketOf(markets, market.marketId),
        }),
    })),
    ...[ReadLawRule, ReadLawRuleSystem, ReadLawRuleTimeline, ReadRetentionRule].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [
          USE_CASE_GATE,
          MarketRegistry,
          LAW_RULE_REPOSITORY,
          // Nothing of identity's: its clean-ups read their periods through these.
          UNIT_OF_WORK,
          CLOCK,
        ],
        useFactory: (
          gate: UseCaseGate,
          markets: MarketRegistry,
          rules: LawRuleRepository,
          unitOfWork: SettingsDependencies['unitOfWork'],
          clock: SettingsDependencies['clock'],
        ) =>
          new type(gate, {
            settings: { unitOfWork, clock },
            rules,
            marketOf: ({ market }) => lawRuleMarketOf(markets, market.marketId),
          }),
      }),
    ),
    ...[
      ReadTaxDifferenceDays,
      ReadTaxDifferenceDaysSystem,
      ReadTaxReportPeriod,
      ReadTaxSecondAdmin,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, SECOND_ADMINS, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, secondAdmins: SecondAdmins, ...values: unknown[]) =>
        new type(gate, { settings: dependenciesOf(values), secondAdmins }),
    })),
    {
      provide: ReadInvoiceIssuer,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, MARKET_SETTING_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
      ) => new ReadInvoiceIssuer(gate, { unitOfWork, settings }),
    },
    // The platform port every clean-up asks, bound by RetentionModule.register.
    {
      provide: RETENTION_PERIODS_SOURCE,
      inject: [ReadRetentionRule, ReadLawRule, ReadLawRuleSystem],
      useFactory: (
        toDelete: ReadRetentionRule,
        inForce: ReadLawRule,
        inForceSystem: ReadLawRuleSystem,
      ) => new SettingsRetentionPeriods({ toDelete, inForce, inForceSystem }),
    },
    // Connections (ADR-0080): the keys of outside services; the catalogue, the vault and the live
    // snapshot come from the global ConnectionsModule.
    PersistenceModule.connectionStore(),
    SubjectRateLimits,
    {
      provide: CONNECTION_TEST_LIMIT,
      inject: [SubjectRateLimits],
      useFactory: (counters: SubjectRateLimits): ConnectionTestLimit =>
        new SubjectConnectionTestLimit(counters),
    },
    ...[
      ViewConnections,
      ViewConnectionHistory,
      DraftConnection,
      ApplyConnectionDraft,
      RestoreConnection,
      RemoveConnection,
      MarkConnectionLeaked,
      ConfirmConnectionAccount,
      TestConnection,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        ConnectionCatalogue,
        CONNECTION_STORE,
        ConnectionVault,
        LiveConnections,
        HostedMarketContexts,
        OUTBOX_WRITER,
        SETTINGS_ADMIN_NAMES,
        ID_GENERATOR,
        ConnectionTester,
        CONNECTION_TEST_LIMIT,
        LiveBusinessRegisterSwitch,
        LiveCourierSwitches,
        LiveMailSendingSwitch,
        APP_CONFIG,
        AI_GATEWAY_CONTROLS,
        AiModelChoices,
        MarketRegistry,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        catalogue: ConnectionCatalogue,
        store: ConnectionStore,
        vault: ConnectionVault,
        live: LiveConnections,
        hosted: HostedMarketContexts,
        outbox: OutboxWriter,
        names: AdminNames,
        ids: IdGenerator,
        tester: ConnectionTester,
        testLimit: ConnectionTestLimit,
        register: LiveBusinessRegisterSwitch,
        couriers: LiveCourierSwitches,
        mailSending: LiveMailSendingSwitch,
        config: AppConfig,
        ai: AiGatewayControls,
        choices: AiModelChoices,
        markets: MarketRegistry,
        ...values: unknown[]
      ) => {
        const settings = dependenciesOf(values);
        const signIn = (context: CallContext) => signInMethodsNow(settings, context);
        // Settings that cannot be read are off here too, as they are for the AI Gateway itself.
        const reached =
          (route: RouteKind): ConnectionSwitch =>
          async (context) => {
            const controls = await ai.read(context).catch(() => null);
            const { marketId } = context.market;
            return controls !== null && choices.routeInUse(marketId, route, controls);
          };
        return new type(gate, {
          ...{ settings, catalogue, store, vault, live, hosted, markets, config },
          ...{ outbox, names, ids, tester, testLimit, startedAt: settings.clock.now() },
          // A service that another page switches on or off names its switch here.
          switches: new Map<string, ConnectionSwitch>([
            ['google-sign-in', async (context) => (await signIn(context)).google],
            ['facebook-sign-in', async (context) => (await signIn(context)).facebook],
            ['claude-bedrock', reached('bedrock-mantle')],
            ['claude-anthropic', reached('anthropic-api')],
            ['mondapac-intelligence', reached('in-house-http')],
            [MAIL_SENDING_CONNECTION, ({ market }) => mailSending.isOn(market.marketId)],
            ...[...connectionSwitches(couriers, register)].map(
              ([service, isOn]): [string, ConnectionSwitch] => [
                service,
                ({ market }) => isOn(market),
              ],
            ),
          ]),
        });
      },
    })),
    {
      provide: FollowedMailSendingSwitch,
      inject: [
        UNIT_OF_WORK,
        MARKET_SETTING_REPOSITORY,
        LiveMailSendingSwitch,
        HostedMarketContexts,
      ],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
        live: LiveMailSendingSwitch,
        hosted: HostedMarketContexts,
      ) =>
        new FollowedMailSendingSwitch(
          { unitOfWork, settings },
          live,
          hosted,
          new Logger(FollowedMailSendingSwitch.name),
        ),
    },
    ...[ViewMailSending, ChangeMailSending].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        CONNECTION_STORE,
        LiveConnections,
        APP_CONFIG,
        FollowedMailSendingSwitch,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        store: ConnectionStore,
        live: LiveConnections,
        config: AppConfig,
        followed: FollowedMailSendingSwitch,
        ...values: unknown[]
      ) =>
        new type(gate, {
          settings: dependenciesOf(values),
          ...{ store, live, isServerReady: config.mailSes !== null },
          followed: (market) => followed.follow(market),
        }),
    })),
    {
      provide: EraseExpiredConnections,
      inject: [USE_CASE_GATE, CONNECTION_STORE, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, store: ConnectionStore, ...values: unknown[]) =>
        new EraseExpiredConnections(gate, { settings: dependenciesOf(values), store }),
    },
    // The platform port identity asks, bound by SellerSignUpSwitchModule.register.
    {
      provide: SELLER_SIGN_UP_SWITCH_SOURCE,
      inject: [UNIT_OF_WORK, MARKET_SETTING_REPOSITORY, MarketRegistry],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
        markets: MarketRegistry,
      ) =>
        new SettingsSellerSignUpSwitch(
          { unitOfWork, settings },
          signUpOpenAtStart(markets),
          new Logger(SettingsSellerSignUpSwitch.name),
        ),
    },
    // The Order acceptance page: a store hours limit with no row is the Market's config value.
    ...[ViewOrderAcceptanceSettings, ChangeOrderAcceptanceSettings].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, MarketRegistry, ...PORTS.map(([, token]) => token)],
        useFactory: (gate: UseCaseGate, markets: MarketRegistry, ...values: unknown[]) =>
          new type(gate, dependenciesOf(values), (context) =>
            storeHoursDefaultOf(markets.get(context.market.marketId).sellers?.storeHours),
          ),
      }),
    ),
    {
      provide: ReadSellerAnswerDays,
      inject: [USE_CASE_GATE, MarketRegistry, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, markets: MarketRegistry, ...values: unknown[]) =>
        new ReadSellerAnswerDays(gate, dependenciesOf(values), answerDaysAtStart(markets)),
    },
    {
      provide: ReadStoreHoursLimits,
      inject: [USE_CASE_GATE, MarketRegistry, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, markets: MarketRegistry, ...values: unknown[]) =>
        new ReadStoreHoursLimits(
          gate,
          dependenciesOf(values),
          (context) => markets.get(context.market.marketId).sellers?.storeHours,
        ),
    },
    // The Market's one blocked words list (reviews v2 phase 0, PR 1b; unified blocked words phase
    // 2): its own tables and repository; the Reviews page still adds and removes its words.
    ...[ViewReviewsBlockedWords, AddReviewsBlockedWords, RemoveReviewsBlockedWord].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [
          USE_CASE_GATE,
          UNIT_OF_WORK,
          BLOCKED_WORD_REPOSITORY,
          MARKET_SETTING_REPOSITORY,
          AUDIT_WRITER,
          STEP_UP_CONSUMER,
          OUTBOX_WRITER,
          ID_GENERATOR,
          CLOCK,
          BLOCKED_WORD_TERMS,
        ],
        useFactory: (
          gate: UseCaseGate,
          unitOfWork: BlockedWordsDependencies['unitOfWork'],
          words: BlockedWordsDependencies['words'],
          settings: BlockedWordsDependencies['settings'],
          audit: BlockedWordsDependencies['audit'],
          stepUp: BlockedWordsDependencies['stepUp'],
          outbox: BlockedWordsDependencies['outbox'],
          ids: BlockedWordsDependencies['ids'],
          clock: BlockedWordsDependencies['clock'],
          terms: BlockedWordTerms,
        ) =>
          new type(gate, {
            unitOfWork,
            words,
            settings,
            audit,
            stepUp,
            outbox,
            ids,
            clock,
            listChanged: (market) => terms.refresh(market),
          }),
      }),
    ),
    // The Market's blocked words page (unified blocked words phase 3): the same list, its
    // categories, import and export.
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    ...[
      ListContentBlockedWords,
      CountContentBlockedWords,
      ExportContentBlockedWords,
      ViewBlockedWordCategories,
      TestBlockedText,
      AddContentBlockedWords,
      ImportContentBlockedWords,
      RemoveContentBlockedWords,
      MoveContentBlockedWords,
      MakeBlockedWordCategory,
      ChangeBlockedWordCategory,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        BLOCKED_WORD_REPOSITORY,
        MARKET_SETTING_REPOSITORY,
        AUDIT_WRITER,
        STEP_UP_CONSUMER,
        OUTBOX_WRITER,
        ID_GENERATOR,
        CLOCK,
        BLOCKED_WORD_TERMS,
        SHEET_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ContentWordsDependencies['unitOfWork'],
        words: ContentWordsDependencies['words'],
        settings: ContentWordsDependencies['settings'],
        audit: ContentWordsDependencies['audit'],
        stepUp: ContentWordsDependencies['stepUp'],
        outbox: ContentWordsDependencies['outbox'],
        ids: ContentWordsDependencies['ids'],
        clock: ContentWordsDependencies['clock'],
        terms: BlockedWordTerms,
        sheetWriter: SheetWriter,
      ) =>
        new type(gate, {
          unitOfWork,
          words,
          settings,
          audit,
          stepUp,
          outbox,
          ids,
          clock,
          listChanged: (market) => terms.refresh(market),
          sheetWriter,
          // The shared XLSX reader: zip limits, no macro or formula, an isolated worker.
          fileParser: xlsxParser,
        }),
    })),
    // "Scan existing content" (blocked words phase 6): reads the modules' registered sources.
    {
      provide: ScanBlockedContent,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        BlockedContentScanSources,
        ContentFilter,
        LiveBlockedWords,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: BlockedWordsDependencies['unitOfWork'],
        sources: BlockedContentScanSources,
        filter: ContentFilter,
        live: LiveBlockedWords,
      ) => new ScanBlockedContent(gate, { unitOfWork, sources, filter, live }),
    },
    // Each server's snapshot of the list, published into the platform's LiveBlockedWords (the
    // content filter reads it there); reviews reads it through the facade.
    HostedMarketContexts,
    {
      provide: BLOCKED_WORD_TERMS,
      inject: [UNIT_OF_WORK, BLOCKED_WORD_REPOSITORY, LiveBlockedWords, HostedMarketContexts],
      useFactory: (
        unitOfWork: BlockedWordsDependencies['unitOfWork'],
        words: BlockedWordsDependencies['words'],
        live: LiveBlockedWords,
        hosted: HostedMarketContexts,
      ) => new CachedBlockedWords({ unitOfWork, words }, live, hosted),
    },
    {
      provide: ReadReviewsBlockedWords,
      inject: [USE_CASE_GATE, BLOCKED_WORD_TERMS],
      useFactory: (gate: UseCaseGate, terms: BlockedWordTerms) =>
        new ReadReviewsBlockedWords(gate, terms),
    },
    // The starter categories and the Market file's starter words, seeded by a worker job.
    {
      provide: SeedBlockedWords,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        BLOCKED_WORD_REPOSITORY,
        MARKET_SETTING_REPOSITORY,
        AUDIT_WRITER,
        OUTBOX_WRITER,
        ID_GENERATOR,
        CLOCK,
        MarketRegistry,
        BLOCKED_WORD_TERMS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: BlockedWordsDependencies['unitOfWork'],
        words: BlockedWordsDependencies['words'],
        settings: BlockedWordsDependencies['settings'],
        audit: BlockedWordsDependencies['audit'],
        outbox: BlockedWordsDependencies['outbox'],
        ids: BlockedWordsDependencies['ids'],
        clock: BlockedWordsDependencies['clock'],
        markets: MarketRegistry,
        terms: BlockedWordTerms,
      ) =>
        new SeedBlockedWords(gate, {
          unitOfWork,
          words,
          settings,
          audit,
          outbox,
          ids,
          clock,
          starterWords: (market) => {
            const config = markets.get(market.marketId);
            const filter = config.contentFilter;
            if (filter === undefined) return null;
            return {
              defaultLanguage: config.defaultLocale.split('-')[0]!.toLowerCase(),
              terms: filter.blockedTerms,
              termLanguages: filter.termLanguages ?? {},
              termCategories: filter.termCategories ?? {},
            };
          },
          listChanged: (market) => terms.refresh(market),
        }),
    },
    registerJobsFrom(
      'settings',
      [SeedBlockedWords, EraseExpiredConnections],
      (seed: SeedBlockedWords, erase: EraseExpiredConnections) => [
        seedBlockedWordsJob(seed),
        eraseExpiredConnectionsJob(erase),
      ],
    ),
    // The External models tab (G4b) checks lists against platform/ai's catalogue; AiModule is
    // global, so its AiModelChoices reaches this module without an import (and without a cycle).
    {
      provide: ViewAiModels,
      inject: [USE_CASE_GATE, AiModelChoices, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, choices: AiModelChoices, ...values: unknown[]) =>
        new ViewAiModels(gate, dependenciesOf(values), choices),
    },
    {
      provide: ChangeAiModels,
      inject: [USE_CASE_GATE, AiModelChoices, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, choices: AiModelChoices, ...values: unknown[]) =>
        new ChangeAiModels(gate, dependenciesOf(values), choices),
    },
    // The Mondapac Intelligence tab (G6b): its checks are AiModelChoices' too; its rollback read
    // (G6e2) is platform/ai's InHouseRollbackStatusRead.
    {
      provide: ViewAiInHouse,
      inject: [
        USE_CASE_GATE,
        AiModelChoices,
        InHouseRollbackStatusRead,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        choices: AiModelChoices,
        rollbacks: InHouseRollbackStatusRead,
        ...values: unknown[]
      ) => new ViewAiInHouse(gate, dependenciesOf(values), choices, rollbacks),
    },
    {
      provide: ChangeAiInHouse,
      inject: [USE_CASE_GATE, AiModelChoices, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, choices: AiModelChoices, ...values: unknown[]) =>
        new ChangeAiInHouse(gate, dependenciesOf(values), choices),
    },
    {
      provide: RevertAiModelsSetting,
      inject: [USE_CASE_GATE, AiModelChoices, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, choices: AiModelChoices, ...values: unknown[]) =>
        new RevertAiModelsSetting(gate, dependenciesOf(values), choices),
    },
    // The panel's history of an AI setting (G4d3) names the admin of each change.
    ...[
      ViewAiGatewayHistory,
      ViewAiModelsHistory,
      ViewReviewsHistory,
      ViewOrderAlertsHistory,
      ViewAdminAlertsHistory,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, SETTINGS_ADMIN_NAMES, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, names: AdminNames, ...values: unknown[]) =>
        new type(gate, { settings: dependenciesOf(values), names }),
    })),
    // Evaluation runs and the playground (G4c) reach platform/ai through AiEvaluationControl;
    // AiModule is global, so it reaches this module without an import.
    ...[ViewAiEvaluations, ViewAiEvaluation, EstimateAiEvaluation, ViewAiPlaygroundSamples].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, AiEvaluationControl],
        useFactory: (gate: UseCaseGate, control: AiEvaluationControl) => new type(gate, control),
      }),
    ),
    // The scorecard's usage and the change preview's estimate (G5e): a read of platform/ai.
    {
      provide: ViewAiModelUsage,
      inject: [USE_CASE_GATE, AiModelUsage],
      useFactory: (gate: UseCaseGate, usage: AiModelUsage) => new ViewAiModelUsage(gate, usage),
    },
    // The cancel and the playground write an audit row (Hassan, PR 1367 L2).
    ...[CancelAiEvaluation, RunAiPlayground].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, AiEvaluationControl, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, control: AiEvaluationControl, ...values: unknown[]) =>
        new type(gate, dependenciesOf(values), control),
    })),
    {
      provide: RunAiEvaluation,
      inject: [USE_CASE_GATE, AiEvaluationControl, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, control: AiEvaluationControl, ...values: unknown[]) =>
        new RunAiEvaluation(gate, dependenciesOf(values), control),
    },
    {
      provide: SETTINGS_ADMIN_NAMES,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade): AdminNames => new FacadeAdminNames(identity),
    },
    {
      provide: ViewSignInMethods,
      inject: [USE_CASE_GATE, IDENTITY_FACADE, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, identity: IdentityFacade, ...values: unknown[]) =>
        new ViewSignInMethods(gate, {
          settings: dependenciesOf(values),
          readiness: new FacadeSignInReadiness(identity),
        }),
    },
    {
      provide: ViewOfferReviewEmergencyStop,
      inject: [USE_CASE_GATE, SETTINGS_ADMIN_NAMES, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, names: AdminNames, ...values: unknown[]) =>
        new ViewOfferReviewEmergencyStop(gate, { settings: dependenciesOf(values), names }),
    },
    {
      provide: SETTINGS_REVERTER,
      inject: PORTS.map(([, token]) => token),
      useFactory: (...values: unknown[]) => new SettingsReverter(dependenciesOf(values)),
    },
    SETTINGS_SYSTEM_CHANGES.reverter(SETTING_SUBJECT_KIND, SETTINGS_REVIEW_AREA, SETTINGS_REVERTER),
    // platform/ai's gateway-settings port (G4), bound by AiModule.register.
    {
      provide: AI_GATEWAY_CONTROLS,
      inject: [UNIT_OF_WORK, MARKET_SETTING_REPOSITORY],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
      ) => new SettingsAiGatewayControls({ unitOfWork, settings }),
    },
    // platform/mail's company-details port (footer management phase 4), bound by MailModule.register.
    {
      provide: MAIL_COMPANY_DETAILS,
      inject: [UNIT_OF_WORK, MARKET_SETTING_REPOSITORY],
      useFactory: (
        unitOfWork: SettingsDependencies['unitOfWork'],
        settings: SettingsDependencies['settings'],
      ) => new SettingsMailCompanyDetails({ unitOfWork, settings }),
    },
    // platform/ai's rollback-notice port (G6e2), bound the same way: the event in settings' outbox.
    PersistenceModule.outboxWriterFor('settings'),
    registerEvents('settings', SETTINGS_EVENTS),
    {
      provide: AI_IN_HOUSE_ROLLBACK_NOTICES,
      inject: [OUTBOX_WRITER],
      useFactory: (outbox: OutboxWriter) => new SettingsAiInHouseRollbackNotices(outbox),
    },
    {
      provide: SETTINGS_FACADE,
      inject: [
        ReadAiDescriptionWriter,
        ReadCartMode,
        ReadMonthlyRevenueTarget,
        ReadOfferReviewPolicy,
        ReadOfferQueueBacklogLimits,
        ReadOrderAcceptance,
        ReadPublicOrderAcceptance,
        ReadReviewsSettings,
        ReadReviewsSettingsSystem,
        ReadReviewsBlockedWords,
        ReadAgentsSettings,
        ReadAgentsSettingsSystem,
        ReadFoodDataSettings,
        ReadFoodDataSettingsSystem,
        ReadOrderAlerts,
        ReadOrderAlertsSystem,
        ReadStoreHoursLimits,
        ReadSignInMethods,
        ReadTaxDifferenceDays,
        ReadTaxDifferenceDaysSystem,
        ReadTaxReportPeriod,
        ReadTaxSecondAdmin,
        ReadLawRule,
        ReadLawRuleSystem,
        ReadLawRuleTimeline,
        ReadSellerAnswerDays,
        ReadInvoiceIssuer,
        ReadSellerRemindersSystem,
      ],
      useFactory: (
        read: ReadAiDescriptionWriter,
        cartMode: ReadCartMode,
        target: ReadMonthlyRevenueTarget,
        offerReview: ReadOfferReviewPolicy,
        backlogLimits: ReadOfferQueueBacklogLimits,
        orderAcceptance: ReadOrderAcceptance,
        publicOrderAcceptance: ReadPublicOrderAcceptance,
        reviews: ReadReviewsSettings,
        reviewsSystem: ReadReviewsSettingsSystem,
        reviewsBlockedWords: ReadReviewsBlockedWords,
        agents: ReadAgentsSettings,
        agentsSystem: ReadAgentsSettingsSystem,
        foodData: ReadFoodDataSettings,
        foodDataSystem: ReadFoodDataSettingsSystem,
        orderAlerts: ReadOrderAlerts,
        orderAlertsSystem: ReadOrderAlertsSystem,
        storeHoursLimits: ReadStoreHoursLimits,
        signInMethods: ReadSignInMethods,
        taxDays: ReadTaxDifferenceDays,
        taxDaysSystem: ReadTaxDifferenceDaysSystem,
        taxReportPeriod: ReadTaxReportPeriod,
        taxSecondAdmin: ReadTaxSecondAdmin,
        lawRule: ReadLawRule,
        lawRuleSystem: ReadLawRuleSystem,
        lawRuleTimeline: ReadLawRuleTimeline,
        sellerAnswerDays: ReadSellerAnswerDays,
        invoiceIssuer: ReadInvoiceIssuer,
        sellerReminders: ReadSellerRemindersSystem,
      ) =>
        new SettingsFacadeImplementation(
          read,
          cartMode,
          target,
          offerReview,
          backlogLimits,
          orderAcceptance,
          publicOrderAcceptance,
          reviews,
          reviewsSystem,
          reviewsBlockedWords,
          agents,
          agentsSystem,
          foodData,
          foodDataSystem,
          orderAlerts,
          orderAlertsSystem,
          storeHoursLimits,
          signInMethods,
          sellerAnswerDays,
          {
            days: taxDays,
            daysSystem: taxDaysSystem,
            reportPeriod: taxReportPeriod,
            secondAdmin: taxSecondAdmin,
            lawRule,
            lawRuleSystem,
            invoiceIssuer,
            lawRuleTimeline,
            sellerReminders,
          },
        ),
    },
  ],
  exports: [
    SETTINGS_FACADE,
    AI_GATEWAY_CONTROLS,
    AI_IN_HOUSE_ROLLBACK_NOTICES,
    MAIL_COMPANY_DETAILS,
    SELLER_SIGN_UP_SWITCH_SOURCE,
    RETENTION_PERIODS_SOURCE,
  ],
})
export class SettingsModule {}
