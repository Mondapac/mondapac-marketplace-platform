import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerCapabilities } from '../../platform/ai/capability-registry';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { CHANGE_TRAIL } from '../../platform/audit/change-trail';
import { changeTrailProvider, IdentityModule } from '../identity';
import { ASSISTANT_LISTS } from './application/insights-saved-filter-list';
import { ListsModule, registerLists } from '../lists';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { ASSISTANT_STEP_UP_ACTIONS } from './contracts/step-up';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { CartModule } from '../cart';
import { CatalogModule } from '../catalog';
import { SellersModule } from '../sellers';
import { NotificationsModule } from '../notifications';
import { SearchModule } from '../search';
import { SettingsModule } from '../settings';
import { MembershipsModule } from '../memberships';
import { PricingModule } from '../pricing';
import { InventoryModule } from '../inventory';
import { CustomersModule } from '../customers';
import { OrderingModule } from '../ordering';
import { PromotionsModule } from '../promotions';
import { ReviewsModule } from '../reviews';
import { ShippingModule } from '../shipping';
import type { AssistantDependencies } from './application/assistant-dependencies';
import { ASSISTANT_RUNTIME } from './application/ports/assistant-runtime';
import { ASSISTANT_SETTINGS_REPOSITORY } from './application/ports/assistant-settings.repository';
import { ASSISTANT_TOOLS } from './application/ports/assistant-tools';
import { CONVERSATION_REPOSITORY } from './application/ports/conversation.repository';
import { FEEDBACK_REPOSITORY } from './application/ports/feedback.repository';
import { INSIGHTS_REPOSITORY } from './application/ports/insights.repository';
import { GUEST_TOKENS } from './application/ports/guest-tokens';
import { IssuePreviewToken } from './application/use-cases/issue-preview-token.use-case';
import { MARKET_CALENDAR } from './application/ports/market-calendar';
import { ASSISTANT_BLOCKED_WORDS } from './application/ports/blocked-words';
import { MESSAGE_LIMITS } from './application/ports/message-limits';
import { PREVIEW_TOKENS } from './application/ports/preview-tokens';
import { QUICK_PROMPTS } from './application/ports/quick-prompts';
import { SPEND_REPOSITORY } from './application/ports/spend.repository';
import {
  SELLER_ASSISTANT_ENTITLEMENTS,
  SELLER_ASSISTANT_RUNTIME,
  SELLER_FILE_RUNTIME,
  SELLER_ASSISTANT_TOOLS,
  SELLER_SETTINGS_REPOSITORY,
  SELLER_USAGE_REPOSITORY,
} from './application/ports/seller-assistant';
import {
  CHANGE_SET_ACCESS,
  CHANGE_SET_REPOSITORY,
} from './application/ports/change-set.repository';
import { ChangeSetDraftProbe } from './application/use-cases/change-set-draft-probe.use-case';
import { ChangeSetPriceProbe } from './application/use-cases/change-set-price-probe.use-case';
import { ChangeSetStockProbe } from './application/use-cases/change-set-stock-probe.use-case';
import { DiscardSellerChangeSet } from './application/use-cases/discard-seller-change-set.use-case';
import { ConfirmSellerBulkEdit } from './application/use-cases/confirm-seller-bulk-edit.use-case';
import { PurgeChangeSets } from './application/use-cases/purge-change-sets.use-case';
import { UseSellerChangeSetRow } from './application/use-cases/use-seller-change-set-row.use-case';
import { ViewSellerChangeSet } from './application/use-cases/view-seller-change-set.use-case';
import { GateChangeSetAccess } from './infrastructure/gate-change-set-access';
import { purgeChangeSetsJob } from './presentation/jobs/purge-change-sets.job';
import { SellerChangeSetSourcesFacadeImplementation } from './presentation/change-set-sources.facade';
import { SellerChangeSetController } from './presentation/seller-change-set.controller';
import { DeleteConversation } from './application/use-cases/delete-conversation.use-case';
import { ListConversations } from './application/use-cases/list-conversations.use-case';
import { ForgetBuyerConversations } from './application/use-cases/forget-buyer-conversations.use-case';
import {
  ASSISTANT_PRIVACY_FACADE,
  type AssistantPrivacyFacade,
} from './contracts/assistant-privacy.facade';
import { PurgeConversations } from './application/use-cases/purge-conversations.use-case';
import { SendGuestMessage } from './application/use-cases/send-guest-message.use-case';
import { ReadGuestListPhoto } from './application/use-cases/read-guest-list-photo.use-case';
import { ReadListPhoto } from './application/use-cases/read-list-photo.use-case';
import { LIST_PHOTO_PREPARER, LIST_PHOTO_RUNTIME } from './application/ports/list-photo';
import { ListPhotoController } from './presentation/list-photo.controller';
import { SendMessage } from './application/use-cases/send-message.use-case';
import { SubmitFeedback } from './application/use-cases/submit-feedback.use-case';
import { SubmitGuestFeedback } from './application/use-cases/submit-guest-feedback.use-case';
import { ViewAssistantInsights } from './application/use-cases/view-assistant-insights.use-case';
import { SetAssistantSettings } from './application/use-cases/set-assistant-settings.use-case';
import { ViewAssistantSettingsHistory } from './application/use-cases/view-assistant-settings-history.use-case';
import { ViewAssistantSettings } from './application/use-cases/view-assistant-settings.use-case';
import { ViewConversation } from './application/use-cases/view-conversation.use-case';
import { ViewStorefrontAssistant } from './application/use-cases/view-storefront-assistant.use-case';
import { AdminCustomerConversations } from './application/use-cases/admin-customer-conversations.use-case';
import {
  ASSISTANT_PERMISSIONS,
  CUSTOMER_CONVERSATIONS_FACADE,
  SELLER_CHANGE_SET_SOURCES_FACADE,
} from './contracts';
import { ASSISTANT_AI_CAPABILITIES } from './contracts/ai-capabilities';
import { CustomerConversationsFacadeImplementation } from './presentation/customer-conversations.facade';
import { ASSISTANT_AUDIT_ACTIONS } from './domain/audit';
import { ASSISTANT_EVENTS } from './domain/events';
import { assistantProviders } from './infrastructure/assistant-providers';
import { AdminAssistantSettingsController } from './presentation/admin-assistant-settings.controller';
import { AdminAssistantInsightsController } from './presentation/admin-assistant-insights.controller';
import { AdminPreviewTokenController } from './presentation/admin-preview-token.controller';
import { ConversationController } from './presentation/conversation.controller';
import { purgeConversationsJob } from './presentation/jobs/purge-conversations.job';
import { StorefrontAssistantController } from './presentation/storefront-assistant.controller';
import { ViewSellerToday } from './application/use-cases/view-seller-today.use-case';
import { SELLER_TODAY_SOURCE } from './application/ports/seller-today';
import { ReadSellerPriceFile } from './application/use-cases/read-seller-price-file.use-case';
import { ReadSellerPriceList } from './application/use-cases/read-seller-price-list.use-case';
import { PRICE_LIST_SOURCE } from './application/ports/price-list-source';
import { SellerAssistantController } from './presentation/seller-assistant.controller';
import { AdminSellerAssistantSettingsController } from './presentation/admin-seller-assistant-settings.controller';
import { SendSellerMessage } from './application/use-cases/send-seller-message.use-case';
import { SetSellerAssistantSettings } from './application/use-cases/set-seller-assistant-settings.use-case';
import { ViewSellerAssistant } from './application/use-cases/view-seller-assistant.use-case';
import { ViewSellerAssistantSettings } from './application/use-cases/view-seller-assistant-settings.use-case';
import { ViewSellerAssistantSettingsHistory } from './application/use-cases/view-seller-assistant-settings-history.use-case';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: AssistantDependencies) => U;

const PORTS: readonly [keyof AssistantDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['settings', ASSISTANT_SETTINGS_REPOSITORY],
  ['runtime', ASSISTANT_RUNTIME],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['conversations', CONVERSATION_REPOSITORY],
  ['spend', SPEND_REPOSITORY],
  ['feedback', FEEDBACK_REPOSITORY],
  ['insights', INSIGHTS_REPOSITORY],
  ['tools', ASSISTANT_TOOLS],
  ['limits', MESSAGE_LIMITS],
  ['guestTokens', GUEST_TOKENS],
  ['calendar', MARKET_CALENDAR],
  ['outbox', OUTBOX_WRITER],
  ['quickPrompts', QUICK_PROMPTS],
  ['previewTokens', PREVIEW_TOKENS],
  ['trail', CHANGE_TRAIL],
  ['stepUp', STEP_UP_CONSUMER],
  ['blockedWords', ASSISTANT_BLOCKED_WORDS],
  ['sellerSettings', SELLER_SETTINGS_REPOSITORY],
  ['sellerUsage', SELLER_USAGE_REPOSITORY],
  ['sellerEntitlements', SELLER_ASSISTANT_ENTITLEMENTS],
  ['sellerRuntime', SELLER_ASSISTANT_RUNTIME],
  ['sellerFileRuntime', SELLER_FILE_RUNTIME],
  ['listPhotoRuntime', LIST_PHOTO_RUNTIME],
  ['listPhotoPreparer', LIST_PHOTO_PREPARER],
  ['sellerTools', SELLER_ASSISTANT_TOOLS],
  ['changeSets', CHANGE_SET_REPOSITORY],
  ['priceLists', PRICE_LIST_SOURCE],
  ['changeSetAccess', CHANGE_SET_ACCESS],
  ['sellerToday', SELLER_TODAY_SOURCE],
];

/** Every assistant use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AssistantDependencies,
      ),
  };
}

/**
 * The buyer assistant (plan sections 2 to 11). Its per-Market settings (package 2): a platform
 * admin switches it on and tunes it; every change is a new insert-only version and an audit row;
 * the storefront reads the safe subset without a session. The conversation (package 4): a
 * customer's or guest's message, answered by the model through `platform/ai` with the READ tools
 * of `search`, `catalog` and `notifications`, checked by the reply guard and streamed as cards and
 * text; conversations are encrypted per conversation and purged by retention; spend is counted
 * per Market day and stops the assistant at a cap. The guardrails and the model API key are not
 * settings. Customers management phase 2b: an admin may see how many conversations a customer had
 * and when, never what was said.
 */
@Module({
  imports: [
    SearchModule,
    CatalogModule,
    SellersModule,
    NotificationsModule,
    IdentityModule,
    CartModule,
    SettingsModule,
    ListsModule,
    // The seller assistant reads the seller's `assistant.seller` entitlement (phase 0).
    MembershipsModule,
    PricingModule,
    InventoryModule,
    // Stage 5: the signed-in buyer's own saved food preferences for the diet basket (DA5).
    CustomersModule,
    // Buyer services (stage 4): delivery area, rating summaries, current offers.
    ShippingModule,
    ReviewsModule,
    PromotionsModule,
    // Order status (stage 4 S4-2): the buyer's own orders, read only.
    OrderingModule,
  ],
  controllers: [
    AdminAssistantSettingsController,
    AdminAssistantInsightsController,
    AdminPreviewTokenController,
    StorefrontAssistantController,
    ConversationController,
    // A buyer's photo of a shopping list (stage 3).
    ListPhotoController,
    // The seller assistant (build phase 0).
    SellerAssistantController,
    AdminSellerAssistantSettingsController,
    // The seller assistant's change sets (build phase 1).
    SellerChangeSetController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('assistant'),
    PersistenceModule.auditTrailReaderFor('assistant'),
    PersistenceModule.outboxWriterFor('assistant'),
    registerEvents('assistant', ASSISTANT_EVENTS),
    changeTrailProvider(),
    registerAuditActions('assistant', ASSISTANT_AUDIT_ACTIONS),
    registerCapabilities('assistant', ASSISTANT_AI_CAPABILITIES),
    registerPermissions('assistant', ASSISTANT_PERMISSIONS),
    registerStepUpActions('assistant', ASSISTANT_STEP_UP_ACTIONS),
    // The insights list's saved filters, through the generic routes of `lists` (rule 14).
    registerLists('assistant', ASSISTANT_LISTS),
    SubjectRateLimits,
    ...assistantProviders,
    ...[
      ViewAssistantSettings,
      ViewAssistantSettingsHistory,
      SetAssistantSettings,
      ViewStorefrontAssistant,
      IssuePreviewToken,
      SendMessage,
      SendGuestMessage,
      // A photo of a shopping list read into lines to check (stage 3).
      ReadListPhoto,
      ReadGuestListPhoto,
      SubmitFeedback,
      SubmitGuestFeedback,
      ViewAssistantInsights,
      ListConversations,
      ViewConversation,
      DeleteConversation,
      PurgeConversations,
      // Account erasure: the buyer's conversations go with the account.
      ForgetBuyerConversations,
      // Customers management phase 2b: the admin's read of a customer's conversation dates.
      AdminCustomerConversations,
      // The seller assistant (build phase 0): the panel's status and messages, the Market card.
      ViewSellerAssistant,
      SendSellerMessage,
      ViewSellerAssistantSettings,
      SetSellerAssistantSettings,
      ViewSellerAssistantSettingsHistory,
      // The price list reader (build phase 1, PR 5).
      ReadSellerPriceList,
      // A picture or PDF of a price list read into a table to check (build phase 4).
      ReadSellerPriceFile,
      ViewSellerToday,
      // The ChangeSet engine (build phase 1): the panel's read and discard, a save's row, purge.
      ViewSellerChangeSet,
      DiscardSellerChangeSet,
      UseSellerChangeSetRow,
      // The bulk edit (build phase 2): the seller's own Continue on a large one.
      ConfirmSellerBulkEdit,
      PurgeChangeSets,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    {
      provide: CHANGE_SET_ACCESS,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) =>
        new GateChangeSetAccess({
          price: new ChangeSetPriceProbe(gate),
          stock: new ChangeSetStockProbe(gate),
          draft: new ChangeSetDraftProbe(gate),
        }),
    },
    {
      provide: SELLER_CHANGE_SET_SOURCES_FACADE,
      inject: [UseSellerChangeSetRow],
      useFactory: (useRow: UseSellerChangeSetRow) =>
        new SellerChangeSetSourcesFacadeImplementation(useRow),
    },
    {
      provide: CUSTOMER_CONVERSATIONS_FACADE,
      inject: [AdminCustomerConversations],
      useFactory: (conversations: AdminCustomerConversations) =>
        new CustomerConversationsFacadeImplementation(conversations),
    },
    {
      provide: ASSISTANT_PRIVACY_FACADE,
      inject: [ForgetBuyerConversations],
      useFactory: (forget: ForgetBuyerConversations): AssistantPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
    registerJobsFrom('assistant', [PurgeConversations], (purge: PurgeConversations) => [
      purgeConversationsJob(purge),
    ]),
    registerJobsFrom('assistant', [PurgeChangeSets], (purge: PurgeChangeSets) => [
      purgeChangeSetsJob(purge),
    ]),
  ],
  exports: [
    ASSISTANT_PRIVACY_FACADE,
    CUSTOMER_CONVERSATIONS_FACADE,
    SELLER_CHANGE_SET_SOURCES_FACADE,
  ],
})
export class AssistantModule {}
