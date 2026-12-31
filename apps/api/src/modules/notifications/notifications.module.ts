import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  AUTHORISATION_CHECK,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { MAIL_SENDER_IDENTITY } from '../../platform/mail/layout/company-details';
import { MAIL_PREVIEWER, MAIL_TRANSPORT } from '../../platform/mail/mail-transport';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { MAIL_TEXTS } from '../../platform/mail/texts/mail-texts-in-force';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { CLOCK } from '../../platform/clock/clock.module';
import type { AppConfig } from '../../platform/config/app-config';
import { APP_CONFIG } from '../../platform/config/config.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { CART_REMINDER_FACADE, CartModule } from '../cart';
import { CATALOG_FACADE, CATALOG_WORK_QUEUE_FACADE, CatalogModule } from '../catalog';
import {
  CUSTOMER_GROUP_AUDIENCE_FACADE,
  CUSTOMERS_READ_FACADE,
  CustomersModule,
} from '../customers';
import { PROMOTIONS_MESSAGES_FACADE, PromotionsModule } from '../promotions';
import { COMMISSION_ANNOUNCEMENTS_FACADE, CommissionPayoutsModule } from '../commission-payouts';
import { APPROVED_SELLERS, SELLERS_FACADE, SellersModule } from '../sellers';
import { SETTINGS_FACADE, SettingsModule } from '../settings';
import { MARKETING_MAIL_RULES } from './application/ports/marketing-mail-rules';
import type { Clock } from '@mondapac/shared-kernel';
import {
  changeActorSourceOf,
  changeTrailProvider,
  IDENTITY_FACADE,
  type IdentityFacade,
  IdentityModule,
} from '../identity';
import { createSystemChangeRegistrar, SYSTEM_REQUEST_RECORDER } from '../system-requests';
import { WALLET_SETTLEMENT_FACADE, WalletModule } from '../wallet';
import { LOYALTY_ENDING_FACADE, LOYALTY_NOTICE_FACADE, LoyaltyModule } from '../loyalty';
import { LANGUAGES_FACADE } from '../languages';
import { CHANGE_ACTOR_SOURCE, CHANGE_TRAIL } from '../../platform/audit/change-trail';
import { BUYER_TERMS_FACADE, LEGAL_FACADE, LegalModule } from '../legal';
import {
  CAMPAIGN_MAIL_REGISTRY,
  CAMPAIGN_PUSH_REGISTRY,
  type CampaignMailRegistry,
  type CampaignPushRegistry,
  MarketingModule,
} from '../marketing';
import { ORDERING_FACADE, OrderingModule } from '../ordering';
import { DiscardMailTextDraft } from './application/use-cases/discard-mail-text-draft.use-case';
import { CountMailTexts } from './application/use-cases/count-mail-texts.use-case';
import { ExportMailTexts } from './application/use-cases/export-mail-texts.use-case';
import { NOTIFICATIONS_LISTS } from './application/saved-filters/list-definitions';
import { FindMailText } from './application/use-cases/find-mail-text.use-case';
import { ListMailTexts } from './application/use-cases/list-mail-texts.use-case';
import { PublishMailText } from './application/use-cases/publish-mail-text.use-case';
import { ReturnMailTexts } from './application/use-cases/return-mail-texts.use-case';
import { SaveMailTextDraft } from './application/use-cases/save-mail-text-draft.use-case';
import { ViewMailTextHistory } from './application/use-cases/view-mail-text-history.use-case';
import { PreviewMailText } from './application/use-cases/preview-mail-text.use-case';
import { TestMailTexts } from './application/use-cases/test-mail-texts.use-case';
import type { MailTextPreviewDependencies } from './application/mail-text-preview-flow';
import { MAIL_TEST_LIMIT } from './application/ports/mail-test-limit';
import type { MailDeliveryDependencies } from './application/mail-delivery-flow';
import {
  MAIL_ADDRESS_MARKS,
  MAIL_BLOCK_REPOSITORY,
  type MailBlockRepository,
} from './application/ports/mail-block.repository';
import { MAIL_DELIVERY_LIMITS } from './application/ports/mail-delivery-limits';
import { MAIL_EVENT_SOURCE } from './application/ports/mail-event-source';
import { FindMailBlock } from './application/use-cases/find-mail-block.use-case';
import { PurgeMailBlocks } from './application/use-cases/purge-mail-blocks.use-case';
import { ReceiveMailEvent } from './application/use-cases/receive-mail-event.use-case';
import { ReleaseMailBlock } from './application/use-cases/release-mail-block.use-case';
import { TestEmailSending } from './application/use-cases/test-email-sending.use-case';
import { AdminMailDeliveryController } from './presentation/admin-mail-delivery.controller';
import { SesMailEventsController } from './presentation/ses-mail-events.controller';
import { purgeMailBlocksJob } from './presentation/jobs/purge-mail-blocks.job';
import { ViewMailText } from './application/use-cases/view-mail-text.use-case';
import {
  SendMailTextNotice,
  type MailTextNoticeDependencies,
} from './application/use-cases/send-mail-text-notice.use-case';
import { FollowMailText } from './application/use-cases/follow-mail-text.use-case';
import type { MailTextTranslationsDependencies } from './application/mail-text-translations-flow';
import { followMailTextsJob } from './presentation/jobs/follow-mail-texts.job';
import type { MailTextDependencies } from './application/mail-text-editing';
import {
  MAIL_TEXT_REVIEW_AREA,
  MAIL_TEXT_SUBJECT_KIND,
} from './application/mail-text-publish-flow';
import { MailTextReverter } from './application/mail-text-reverter';
import { ListsModule, registerLists } from '../lists';
import { MAIL_TEXT_ADMIN_REPOSITORY } from './application/ports/mail-text-admin.repository';
import { NOTIFICATIONS_EVENTS } from './domain/events';
import { AdminMailTextsController } from './presentation/admin-mail-texts.controller';
import { mailTextSubscriptions } from './presentation/subscribers/mail-text.subscriptions';
import { SendCampaignMail } from './application/use-cases/send-campaign-mail.use-case';
import { SendCampaignMailSample } from './application/use-cases/send-campaign-mail-sample.use-case';
import { ViewCampaignMailReadiness } from './application/use-cases/view-campaign-mail-readiness.use-case';
import { ViewCampaignMailReadinessSystem } from './application/use-cases/view-campaign-mail-readiness-system.use-case';
import { NotificationsCampaignMailSender } from './presentation/campaign-mail-sender';
import {
  MARKETING_MAIL_SLOT_REPOSITORY,
  type MarketingMailSlotRepository,
} from './application/ports/marketing-mail-slot.repository';
import { PurgeMarketingMailSlots } from './application/use-cases/purge-marketing-mail-slots.use-case';
import { purgeMarketingMailSlotsJob } from './presentation/jobs/purge-marketing-mail-slots.job';
import { AUTOMATIC_MAIL_REPOSITORY } from './application/ports/automatic-mail.repository';
import type { AutomaticMailDependencies } from './application/automatic-mail-flow';
import { SendAutomaticMails } from './application/use-cases/send-automatic-mails.use-case';
import type { AutomaticMailAdminDependencies } from './application/automatic-mail-switch-flow';
import { ChangeAutomaticMailTimes } from './application/use-cases/change-automatic-mail-times.use-case';
import { SwitchAutomaticMail } from './application/use-cases/switch-automatic-mail.use-case';
import { ViewAutomaticMails } from './application/use-cases/view-automatic-mails.use-case';
import { AdminAutomaticMailsController } from './presentation/admin-automatic-mails.controller';
import { COMMISSION_CHANGE_NOTICE_REPOSITORY } from './application/ports/commission-change-notice.repository';
import {
  SendCommissionChangeNotices,
  type CommissionChangeNoticeDependencies,
} from './application/use-cases/send-commission-change-notices.use-case';
import { sendCommissionChangeNoticesJob } from './presentation/jobs/send-commission-change-notices.job';
import { POINTS_CHANGE_NOTICE_REPOSITORY } from './application/ports/points-change-notice.repository';
import { TERMS_NOTICE_REPOSITORY } from './application/ports/terms-notice.repository';
import {
  SendPointsChangeNotices,
  type PointsChangeNoticeDependencies,
} from './application/use-cases/send-points-change-notices.use-case';
import {
  SendTermsNotices,
  type TermsNoticeDependencies,
} from './application/use-cases/send-terms-notices.use-case';
import { sendTermsNoticesJob } from './presentation/jobs/send-terms-notices.job';
import { sendPointsChangeNoticesJob } from './presentation/jobs/send-points-change-notices.job';
import { POINTS_END_REMINDER_REPOSITORY } from './application/ports/points-end-reminder.repository';
import {
  SendPointsEndReminders,
  type PointsEndReminderDependencies,
} from './application/use-cases/send-points-end-reminders.use-case';
import { sendPointsEndRemindersJob } from './presentation/jobs/send-points-end-reminders.job';
import { sendAutomaticMailsJob } from './presentation/jobs/send-automatic-mails.job';
import type { MarketingDependencies } from './application/marketing-mail-flow';
import type { InAppNoticeDependencies } from './application/in-app-notice-flow';
import type { CampaignPushDependencies } from './application/campaign-push-flow';
import type { CustomerPushDependencies } from './application/customer-push-flow';
import { CUSTOMER_PUSH_DEVICE_REPOSITORY } from './application/ports/customer-push-devices';
import type { PushDeviceDependencies } from './application/push-device-flow';
import type { OrderMailDependencies } from './application/order-mail-flow';
import type { NotificationsDependencies } from './application/notifications-dependencies';
import {
  CART_REMINDER_REPOSITORY,
  type CartReminderRepository,
} from './application/ports/cart-reminder.repository';
import { IN_APP_NOTICE_REPOSITORY } from './application/ports/in-app-notice.repository';
import { PUSH_DELIVERY_REPOSITORY } from './application/ports/push-delivery.repository';
import { OFFER_QUEUE_BACKLOG_REPOSITORY } from './application/ports/offer-queue-backlog.repository';
import {
  PUSH_DEVICE_REPOSITORY,
  PUSH_SUBSCRIPTION_SEALER,
  PUSH_TRANSPORT,
} from './application/ports/push-devices';
import { NOTIFICATIONS_POLICY } from './application/ports/notifications-policy';
import { SUPPORT_CONTACT_REPOSITORY } from './application/ports/support-contact.repository';
import { UNSUBSCRIBE_TOKENS } from './application/ports/unsubscribe-tokens';
import { CountOwnUnreadNotices } from './application/use-cases/count-own-unread-notices.use-case';
import { ListOwnNotices } from './application/use-cases/list-own-notices.use-case';
import { MarkOwnNoticesRead } from './application/use-cases/mark-own-notices-read.use-case';
import { PurgeExpiredNotices } from './application/use-cases/purge-expired-notices.use-case';
import { PurgeExpiredPushDevices } from './application/use-cases/purge-expired-push-devices.use-case';
import { RaisePushDeliveryAlert } from './application/use-cases/raise-push-delivery-alert.use-case';
import { ViewPushDelivery } from './application/use-cases/view-push-delivery.use-case';
import { DropPushDevicesWithoutAccess } from './application/use-cases/drop-push-devices-without-access.use-case';
import { ConfirmCustomerPushDevice } from './application/use-cases/confirm-customer-push-device.use-case';
import { ListOwnCustomerPushDevices } from './application/use-cases/list-own-customer-push-devices.use-case';
import { ReadCustomersWithPushDevices } from './application/use-cases/read-customers-with-push-devices.use-case';
import { SendCampaignPush } from './application/use-cases/send-campaign-push.use-case';
import { SendCampaignPushSample } from './application/use-cases/send-campaign-push-sample.use-case';
import { ViewCampaignPushReadiness } from './application/use-cases/view-campaign-push-readiness.use-case';
import { ViewCampaignPushReadinessSystem } from './application/use-cases/view-campaign-push-readiness-system.use-case';
import { StopOwnCustomerPush } from './application/use-cases/stop-own-customer-push.use-case';
import { TurnOffCustomerPushDevice } from './application/use-cases/turn-off-customer-push-device.use-case';
import { TurnOnCustomerPushDevice } from './application/use-cases/turn-on-customer-push-device.use-case';
import { ListOwnPushDevices } from './application/use-cases/list-own-push-devices.use-case';
import { SendOrderPush } from './application/use-cases/send-order-push.use-case';
import { TurnOffPushDevice } from './application/use-cases/turn-off-push-device.use-case';
import { TurnOnPushDevice } from './application/use-cases/turn-on-push-device.use-case';
import {
  RaiseOfferQueueBacklogAlert,
  type OfferQueueBacklogDependencies,
} from './application/use-cases/raise-offer-queue-backlog-alert.use-case';
import { RecordAdminReviewNotice } from './application/use-cases/record-admin-review-notice.use-case';
import { RecordCustomerNotice } from './application/use-cases/record-customer-notice.use-case';
import { RecordSellerNotice } from './application/use-cases/record-seller-notice.use-case';
import { RecordSellerOrderNotices } from './application/use-cases/record-seller-order-notices.use-case';
import {
  SendCartReminders,
  type CartReminderDependencies,
} from './application/use-cases/send-cart-reminders.use-case';
import { SendOrderConfirmationMail } from './application/use-cases/send-order-confirmation-mail.use-case';
import { SendOrderAcceptedMail } from './application/use-cases/send-order-accepted-mail.use-case';
import { SendOrderReadyMail } from './application/use-cases/send-order-ready-mail.use-case';
import { SendOrderShippedMail } from './application/use-cases/send-order-shipped-mail.use-case';
import { SendItemUnavailableRefundMail } from './application/use-cases/send-item-unavailable-refund-mail.use-case';
import { SendSellerNewOrderMail } from './application/use-cases/send-seller-new-order-mail.use-case';
import {
  SendSeoIndexingChangedMail,
  type SeoIndexingMailDependencies,
} from './application/use-cases/send-seo-indexing-changed-mail.use-case';
import {
  SendCreditSettledMail,
  type CreditSettledMailDependencies,
} from './application/use-cases/send-credit-settled-mail.use-case';
import { SendSellerOrderDisputedMail } from './application/use-cases/send-seller-order-disputed-mail.use-case';
import { disputeNoticeSubscriptions } from './presentation/subscribers/dispute-notice.subscriptions';
import { acceptanceReminderNoticeSubscriptions } from './presentation/subscribers/acceptance-reminder-notice.subscriptions';
import { SetSupportContact } from './application/use-cases/set-support-contact.use-case';
import { UnsubscribeMarketingEmail } from './application/use-cases/unsubscribe-marketing-email.use-case';
import { ViewPublicSupportContact } from './application/use-cases/view-public-support-contact.use-case';
import { SUPPORT_CONTACT_FACADE } from './contracts/support-contact.facade';
import {
  NOTIFICATIONS_ORDER_MAILS_FACADE,
  type OrderMailsFacade,
} from './contracts/order-mails.facade';
import {
  BUYER_ORDER_MAIL_REPOSITORY,
  type BuyerOrderMailRepository,
} from './application/ports/buyer-order-mail.repository';
import { ListBuyerOrderMails } from './application/use-cases/list-buyer-order-mails.use-case';
import { CUSTOMER_REMINDERS_FACADE } from './contracts/customer-reminders.facade';
import { AdminCustomerCartReminders } from './application/use-cases/admin-customer-cart-reminders.use-case';
import { CustomerRemindersFacadeImplementation } from './presentation/customer-reminders.facade';
import { SupportContactFacadeImplementation } from './presentation/support-contact.facade';
import { ViewSupportContactHistory } from './application/use-cases/view-support-contact-history.use-case';
import { ViewSupportContact } from './application/use-cases/view-support-contact.use-case';
import { ViewUnsubscribeLink } from './application/use-cases/view-unsubscribe-link.use-case';
import { NOTIFICATIONS_PERMISSIONS, NOTIFICATIONS_STEP_UP_ACTIONS } from './contracts';
import { NOTIFICATIONS_AUDIT_ACTIONS } from './domain/audit';
import { notificationsProviders } from './infrastructure/notifications-providers';
import { AdminNoticesController } from './presentation/admin-notices.controller';
import { CustomerNoticesController } from './presentation/customer-notices.controller';
import { purgeExpiredNoticesJob } from './presentation/jobs/purge-expired-notices.job';
import { purgeExpiredPushDevicesJob } from './presentation/jobs/purge-expired-push-devices.job';
import { raisePushDeliveryAlertJob } from './presentation/jobs/raise-push-delivery-alert.job';
import { raiseOfferQueueBacklogAlertJob } from './presentation/jobs/raise-offer-queue-backlog-alert.job';
import { sendCartRemindersJob } from './presentation/jobs/send-cart-reminders.job';
import { sendReviewRequestsJob } from './presentation/jobs/send-review-requests.job';
import { sendReviewHelpfulNoticesJob } from './presentation/jobs/send-review-helpful-notices.job';
import {
  SendReviewHelpfulNotices,
  type ReviewHelpfulNoticeDependencies,
} from './application/use-cases/send-review-helpful-notices.use-case';
import { REVIEW_HELPFUL_NOTICE_REPOSITORY } from './application/ports/review-helpful-notice.repository';
import { reviewRequestSubscriptions } from './presentation/subscribers/review-request.subscriptions';
import {
  RecordReviewRequest,
  type RecordReviewRequestDependencies,
} from './application/use-cases/record-review-request.use-case';
import {
  SendReviewRequests,
  type ReviewRequestDependencies,
} from './application/use-cases/send-review-requests.use-case';
import { REVIEW_REQUEST_REPOSITORY } from './application/ports/review-request.repository';
import { REVIEWS_FACADE, ReviewsModule } from '../reviews';
import { SELLER_FIRST_DAYS_REPOSITORY } from './application/ports/seller-first-days.repository';
import type { SellerFirstDaysDependencies } from './application/seller-first-days-flow';
import { RecordApprovedSeller } from './application/use-cases/record-approved-seller.use-case';
import { SendFirstProductLiveMail } from './application/use-cases/send-first-product-live-mail.use-case';
import { SendPayoutAccountChangedMail } from './application/use-cases/send-payout-account-changed-mail.use-case';
import { payoutAccountChangeSubscriptions } from './presentation/subscribers/payout-account-change.subscriptions';
import { SendPayoutAccountReminderMail } from './application/use-cases/send-payout-account-reminder-mail.use-case';
import { payoutAccountReminderSubscriptions } from './presentation/subscribers/payout-account-reminder.subscriptions';
import { SendNoProductReminders } from './application/use-cases/send-no-product-reminders.use-case';
import { sellerFirstDaysJob } from './presentation/jobs/seller-first-days.job';
import { sellerFirstDaysSubscriptions } from './presentation/subscribers/seller-first-days.subscriptions';
import { AdminPushDeliveryController } from './presentation/admin-push-delivery.controller';
import { NotificationsCampaignPushSender } from './presentation/campaign-push-sender';
import { CustomerPushController } from './presentation/customer-push.controller';
import { SellerPushController } from './presentation/seller-push.controller';
import {
  orderPushSubscriptions,
  pushAccessSubscriptions,
} from './presentation/subscribers/push.subscriptions';
import { SellerNoticesController } from './presentation/seller-notices.controller';
import { systemRequestNoticeSubscriptions } from './presentation/subscribers/system-request-notice.subscriptions';
import { reviewNoticeSubscriptions } from './presentation/subscribers/review-notice.subscriptions';
import { customerReviewNoticeSubscriptions } from './presentation/subscribers/customer-review-notice.subscriptions';
import { payoutNoticeSubscriptions } from './presentation/subscribers/payout-notice.subscriptions';
import { inAppNoticeSubscriptions } from './presentation/subscribers/in-app-notice.subscriptions';
import { orderMailSubscriptions } from './presentation/subscribers/order-mail.subscriptions';
import {
  creditSettledMailSubscriptions,
  creditTakenBackMailSubscriptions,
} from './presentation/subscribers/credit-settled-mail.subscriptions';
import {
  SendCreditTakenBackMail,
  type CreditTakenBackMailDependencies,
} from './application/use-cases/send-credit-taken-back-mail.use-case';
import { seoIndexingMailSubscriptions } from './presentation/subscribers/seo-indexing-mail.subscriptions';
import { AdminSupportContactController } from './presentation/support-contact.controller';
import { PublicSupportContactController } from './presentation/public-support-contact.controller';
import { SupportMessageController } from './presentation/support-message.controller';
import { SendSupportMessage } from './application/use-cases/send-support-message.use-case';
import type { SupportMessageDependencies } from './application/support-message-flow';
import { UnsubscribeController } from './presentation/unsubscribe.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: NotificationsDependencies) => U;

const PORTS: readonly [keyof NotificationsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['contacts', SUPPORT_CONTACT_REPOSITORY],
  ['policy', NOTIFICATIONS_POLICY],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['trail', CHANGE_TRAIL],
];

/** Every notifications use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as NotificationsDependencies,
      ),
  };
}

const ORDER_MAIL_PORTS: readonly [keyof OrderMailDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['ordering', ORDERING_FACADE],
  ['catalog', CATALOG_FACADE],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['orderMails', BUYER_ORDER_MAIL_REPOSITORY],
  ['clock', CLOCK],
];

/** The order mail use cases share one dependency object (facades, transport and policy). */
function orderMailProvider<U>(
  type: new (gate: UseCaseGate, deps: OrderMailDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...ORDER_MAIL_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          ORDER_MAIL_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as OrderMailDependencies,
      ),
  };
}

const MARKETING_PORTS: readonly [keyof MarketingDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['contacts', SUPPORT_CONTACT_REPOSITORY],
  ['legal', LEGAL_FACADE],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['tokens', UNSUBSCRIBE_TOKENS],
  ['clock', CLOCK],
  ['slots', MARKETING_MAIL_SLOT_REPOSITORY],
  ['rules', MARKETING_MAIL_RULES],
  ['sender', MAIL_SENDER_IDENTITY],
];

/** Marks that notifications registered itself as the sender of marketing's campaign mail. */
const CAMPAIGN_MAIL_REGISTRATION = Symbol('NOTIFICATIONS_CAMPAIGN_MAIL_REGISTRATION');

/** The use cases of marketing mail share one dependency object. */
function marketingProvider<U>(
  type: new (gate: UseCaseGate, deps: MarketingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MARKETING_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          MARKETING_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MarketingDependencies,
      ),
  };
}

const CART_REMINDER_PORTS: readonly [keyof CartReminderDependencies, InjectionToken][] = [
  ...MARKETING_PORTS,
  ['carts', CART_REMINDER_FACADE],
  ['reminders', CART_REMINDER_REPOSITORY],
];

/** The cart reminder (personalization 1c): the marketing ports plus cart and its record. */
const cartReminderProvider: FactoryProvider<SendCartReminders> = {
  provide: SendCartReminders,
  inject: [USE_CASE_GATE, ...CART_REMINDER_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendCartReminders(
      gate,
      Object.fromEntries(
        CART_REMINDER_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as CartReminderDependencies,
    ),
};

const AUTOMATIC_MAIL_PORTS: readonly [keyof AutomaticMailDependencies, InjectionToken][] = [
  ...MARKETING_PORTS,
  ['customers', CUSTOMERS_READ_FACADE],
  ['audience', CUSTOMER_GROUP_AUDIENCE_FACADE],
  ['promotions', PROMOTIONS_MESSAGES_FACADE],
  ['mails', AUTOMATIC_MAIL_REPOSITORY],
];

/** The automatic emails (marketing plan PR 5.4): the marketing ports plus who they are due for. */
const automaticMailProvider: FactoryProvider<SendAutomaticMails> = {
  provide: SendAutomaticMails,
  inject: [USE_CASE_GATE, ...AUTOMATIC_MAIL_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendAutomaticMails(
      gate,
      Object.fromEntries(
        AUTOMATIC_MAIL_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as AutomaticMailDependencies,
    ),
};

const COMMISSION_CHANGE_PORTS: readonly [
  keyof CommissionChangeNoticeDependencies,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['commission', COMMISSION_ANNOUNCEMENTS_FACADE],
  ['sellers', APPROVED_SELLERS],
  ['records', COMMISSION_CHANGE_NOTICE_REPOSITORY],
  ['notices', IN_APP_NOTICE_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** What sellers are told about the Market's commission (ADR-0077). */
const commissionChangeProvider: FactoryProvider<SendCommissionChangeNotices> = {
  provide: SendCommissionChangeNotices,
  inject: [USE_CASE_GATE, ...COMMISSION_CHANGE_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendCommissionChangeNotices(
      gate,
      Object.fromEntries(
        COMMISSION_CHANGE_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as CommissionChangeNoticeDependencies,
    ),
};

const POINTS_CHANGE_PORTS: readonly [keyof PointsChangeNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['loyalty', LOYALTY_NOTICE_FACADE],
  ['notices', POINTS_CHANGE_NOTICE_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
];

/** The mail about a change of the points program (marketing plan R20, PR 6.2). */
const pointsChangeProvider: FactoryProvider<SendPointsChangeNotices> = {
  provide: SendPointsChangeNotices,
  inject: [USE_CASE_GATE, ...POINTS_CHANGE_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendPointsChangeNotices(
      gate,
      Object.fromEntries(
        POINTS_CHANGE_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as PointsChangeNoticeDependencies,
    ),
};

const TERMS_NOTICE_PORTS: readonly [keyof TermsNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['legal', BUYER_TERMS_FACADE],
  ['settings', SETTINGS_FACADE],
  ['notices', TERMS_NOTICE_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
];

/** The mail about a new version of the Terms of use (lawyer's answer 24). */
const termsNoticeProvider: FactoryProvider<SendTermsNotices> = {
  provide: SendTermsNotices,
  inject: [USE_CASE_GATE, ...TERMS_NOTICE_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendTermsNotices(
      gate,
      Object.fromEntries(
        TERMS_NOTICE_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as TermsNoticeDependencies,
    ),
};

const POINTS_END_PORTS: readonly [keyof PointsEndReminderDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['loyalty', LOYALTY_ENDING_FACADE],
  ['reminders', POINTS_END_REMINDER_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
];

/** The reminders before unused points end (marketing PR 6.7). */
const pointsEndProvider: FactoryProvider<SendPointsEndReminders> = {
  provide: SendPointsEndReminders,
  inject: [USE_CASE_GATE, ...POINTS_END_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendPointsEndReminders(
      gate,
      Object.fromEntries(
        POINTS_END_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as PointsEndReminderDependencies,
    ),
};

const AUTOMATIC_MAIL_ADMIN_PORTS: readonly [
  keyof AutomaticMailAdminDependencies,
  InjectionToken,
][] = [
  ...PORTS,
  ['mails', AUTOMATIC_MAIL_REPOSITORY],
  ['stepUp', STEP_UP_CONSUMER],
  ['sender', MAIL_SENDER_IDENTITY],
];

/** The admin page of the automatic emails: the switches, the counts and the audit. */
function automaticMailAdminProvider<U>(
  type: new (gate: UseCaseGate, deps: AutomaticMailAdminDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...AUTOMATIC_MAIL_ADMIN_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          AUTOMATIC_MAIL_ADMIN_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AutomaticMailAdminDependencies,
      ),
  };
}

const MAIL_TEXT_PORTS: readonly [keyof MailTextDependencies, InjectionToken][] = [
  ...PORTS,
  ['texts', MAIL_TEXT_ADMIN_REPOSITORY],
  ['ids', ID_GENERATOR],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['review', SYSTEM_REQUEST_RECORDER],
  ['authorisation', AUTHORISATION_CHECK],
  ['languages', LANGUAGES_FACADE],
];
const mailTextPortsOf = (values: readonly unknown[]) =>
  Object.fromEntries(
    MAIL_TEXT_PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as MailTextDependencies;

/** The texts of the emails (email texts plan PR 1.1): the use cases share one dependency object. */
function mailTextProvider<U>(
  type: new (gate: UseCaseGate, deps: MailTextDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MAIL_TEXT_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, mailTextPortsOf(values)),
  };
}

/** The file of the Emails list needs the writer of the sheets beside the shared ports. */
const mailTextExportProvider: FactoryProvider<ExportMailTexts> = {
  provide: ExportMailTexts,
  inject: [USE_CASE_GATE, SHEET_WRITER, ...MAIL_TEXT_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, sheetWriter: SheetWriter, ...values: unknown[]) =>
    new ExportMailTexts(gate, { ...mailTextPortsOf(values), sheetWriter }),
};

const MAIL_TEXT_PREVIEW_PORTS: readonly [keyof MailTextPreviewDependencies, InjectionToken][] = [
  ...MAIL_TEXT_PORTS,
  ['identity', IDENTITY_FACADE],
  ['previewer', MAIL_PREVIEWER],
  ['transport', MAIL_TRANSPORT],
  ['sender', MAIL_SENDER_IDENTITY],
  ['testLimit', MAIL_TEST_LIMIT],
];

/** The preview and the test of an email's text (email texts plan PR 1.5). */
function mailTextPreviewProvider<U>(
  type: new (gate: UseCaseGate, deps: MailTextPreviewDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MAIL_TEXT_PREVIEW_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          MAIL_TEXT_PREVIEW_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MailTextPreviewDependencies,
      ),
  };
}

const MAIL_DELIVERY_PORTS: readonly [
  Exclude<keyof MailDeliveryDependencies, 'origin'>,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['blocks', MAIL_BLOCK_REPOSITORY],
  ['marks', MAIL_ADDRESS_MARKS],
  ['events', MAIL_EVENT_SOURCE],
  ['limits', MAIL_DELIVERY_LIMITS],
  ['notices', IN_APP_NOTICE_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['policy', NOTIFICATIONS_POLICY],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Bounces and complaints of Amazon SES, and Settings › Email sending (Connections PR 9). */
function mailDeliveryProvider<U>(
  type: new (gate: UseCaseGate, deps: MailDeliveryDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, APP_CONFIG, ...MAIL_DELIVERY_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, { mailSes }: AppConfig, ...values: unknown[]) =>
      new type(gate, {
        ...Object.fromEntries(MAIL_DELIVERY_PORTS.map(([name], index) => [name, values[index]])),
        origin: mailSes,
      } as unknown as MailDeliveryDependencies),
  };
}

const MAIL_TEXT_REVERTER = Symbol('NOTIFICATIONS_REVERTER:mail-text');
/** The module's own registrar for System requests (never exported). */
const NOTIFICATIONS_SYSTEM_CHANGES = createSystemChangeRegistrar('notifications');

const MAIL_TEXT_NOTICE_PORTS: readonly [keyof MailTextNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['texts', MAIL_TEXT_ADMIN_REPOSITORY],
  ['identity', IDENTITY_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['policy', NOTIFICATIONS_POLICY],
];

/** The mail to the publishers when the text of an email changed. */
const mailTextNoticeProvider: FactoryProvider<SendMailTextNotice> = {
  provide: SendMailTextNotice,
  inject: [USE_CASE_GATE, ...MAIL_TEXT_NOTICE_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendMailTextNotice(
      gate,
      Object.fromEntries(
        MAIL_TEXT_NOTICE_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as MailTextNoticeDependencies,
    ),
};

/** The translations of the emails follow the English in force (email texts plan PR 1.3). */
const followMailTextProvider: FactoryProvider<FollowMailText> = {
  provide: FollowMailText,
  inject: [USE_CASE_GATE, UNIT_OF_WORK, MAIL_TEXT_ADMIN_REPOSITORY, LANGUAGES_FACADE],
  useFactory: (
    gate: UseCaseGate,
    unitOfWork: UnitOfWork,
    texts: MailTextTranslationsDependencies['texts'],
    languages: MailTextTranslationsDependencies['languages'],
  ) => new FollowMailText(gate, { unitOfWork, texts, languages }),
};

const REVIEW_REQUEST_PORTS: readonly [keyof ReviewRequestDependencies, InjectionToken][] = [
  ...MARKETING_PORTS,
  ['reviews', REVIEWS_FACADE],
  ['requests', REVIEW_REQUEST_REPOSITORY],
];

/** The review request mail (reviews v2 phase 5): the marketing ports plus reviews and its record. */
const reviewRequestProvider: FactoryProvider<SendReviewRequests> = {
  provide: SendReviewRequests,
  inject: [USE_CASE_GATE, ...REVIEW_REQUEST_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendReviewRequests(
      gate,
      Object.fromEntries(
        REVIEW_REQUEST_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as ReviewRequestDependencies,
    ),
};

const REVIEW_HELPFUL_PORTS: readonly [keyof ReviewHelpfulNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['notices', IN_APP_NOTICE_REPOSITORY],
  ['helpful', REVIEW_HELPFUL_NOTICE_REPOSITORY],
  ['reviews', REVIEWS_FACADE],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The buyer's "your review was marked helpful" notice (reviews v2 phase 5b). */
const reviewHelpfulProvider: FactoryProvider<SendReviewHelpfulNotices> = {
  provide: SendReviewHelpfulNotices,
  inject: [USE_CASE_GATE, ...REVIEW_HELPFUL_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendReviewHelpfulNotices(
      gate,
      Object.fromEntries(
        REVIEW_HELPFUL_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as ReviewHelpfulNoticeDependencies,
    ),
};

const RECORD_REVIEW_REQUEST_PORTS: readonly [
  keyof RecordReviewRequestDependencies,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['ordering', ORDERING_FACADE],
  ['requests', REVIEW_REQUEST_REPOSITORY],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
];

/** Keeps a delivered seller order for the review request mail (reviews v2 phase 5). */
const recordReviewRequestProvider: FactoryProvider<RecordReviewRequest> = {
  provide: RecordReviewRequest,
  inject: [USE_CASE_GATE, ...RECORD_REVIEW_REQUEST_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new RecordReviewRequest(
      gate,
      Object.fromEntries(
        RECORD_REVIEW_REQUEST_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as RecordReviewRequestDependencies,
    ),
};

const SELLER_FIRST_DAYS_PORTS: readonly [keyof SellerFirstDaysDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['firstDays', SELLER_FIRST_DAYS_REPOSITORY],
  ['catalog', CATALOG_FACADE],
  ['sellers', SELLERS_FACADE],
  ['identity', IDENTITY_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
];

/** The mails of a seller's first days (seller sign-up PR 3.4) share one dependency object. */
function sellerFirstDaysProvider<U>(
  type: new (gate: UseCaseGate, deps: SellerFirstDaysDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SELLER_FIRST_DAYS_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SELLER_FIRST_DAYS_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SellerFirstDaysDependencies,
      ),
  };
}

const IN_APP_NOTICE_PORTS: readonly [keyof InAppNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['notices', IN_APP_NOTICE_REPOSITORY],
  ['ordering', ORDERING_FACADE],
  ['catalog', CATALOG_FACADE],
  ['authorisation', AUTHORISATION_CHECK],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The in-app notice use cases share one dependency object. */
function inAppNoticeProvider<U>(
  type: new (gate: UseCaseGate, deps: InAppNoticeDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...IN_APP_NOTICE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          IN_APP_NOTICE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as InAppNoticeDependencies,
      ),
  };
}

const PUSH_DEVICE_PORTS: readonly [keyof PushDeviceDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['devices', PUSH_DEVICE_REPOSITORY],
  ['customerDevices', CUSTOMER_PUSH_DEVICE_REPOSITORY],
  ['delivery', PUSH_DELIVERY_REPOSITORY],
  ['notices', IN_APP_NOTICE_REPOSITORY],
  ['sealer', PUSH_SUBSCRIPTION_SEALER],
  ['transport', PUSH_TRANSPORT],
  ['identity', IDENTITY_FACADE],
  ['ordering', ORDERING_FACADE],
  ['sellers', SELLERS_FACADE],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The phone notification use cases (Web Push, panel sound phase 2) share one dependency object. */
function pushDeviceProvider<U>(
  type: new (gate: UseCaseGate, deps: PushDeviceDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PUSH_DEVICE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PUSH_DEVICE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PushDeviceDependencies,
      ),
  };
}

const CUSTOMER_PUSH_PORTS: readonly [keyof CustomerPushDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['customerDevices', CUSTOMER_PUSH_DEVICE_REPOSITORY],
  ['sealer', PUSH_SUBSCRIPTION_SEALER],
  ['transport', PUSH_TRANSPORT],
  ['legal', LEGAL_FACADE],
  ['policy', NOTIFICATIONS_POLICY],
  ['rules', MARKETING_MAIL_RULES],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The customer's marketing notifications (marketing plan PR 5.5) share one dependency object. */
function customerPushProvider<U>(
  type: new (gate: UseCaseGate, deps: CustomerPushDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...CUSTOMER_PUSH_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          CUSTOMER_PUSH_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as CustomerPushDependencies,
      ),
  };
}

const CAMPAIGN_PUSH_PORTS: readonly [keyof CampaignPushDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['legal', LEGAL_FACADE],
  ['identity', IDENTITY_FACADE],
  ['languages', LANGUAGES_FACADE],
  ['policy', NOTIFICATIONS_POLICY],
  ['clock', CLOCK],
  ['slots', MARKETING_MAIL_SLOT_REPOSITORY],
  ['rules', MARKETING_MAIL_RULES],
  ['customerDevices', CUSTOMER_PUSH_DEVICE_REPOSITORY],
  ['sealer', PUSH_SUBSCRIPTION_SEALER],
  ['push', PUSH_TRANSPORT],
  ['mail', MAIL_TRANSPORT],
];

/** Marks that notifications registered itself as the sender of marketing's campaign notifications. */
const CAMPAIGN_PUSH_REGISTRATION = Symbol('NOTIFICATIONS_CAMPAIGN_PUSH_REGISTRATION');

/** The notifications of campaigns (marketing plan PR 5.5) share one dependency object. */
function campaignPushProvider<U>(
  type: new (gate: UseCaseGate, deps: CampaignPushDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...CAMPAIGN_PUSH_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          CAMPAIGN_PUSH_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as CampaignPushDependencies,
      ),
  };
}

const OFFER_QUEUE_BACKLOG_PORTS: readonly [keyof OfferQueueBacklogDependencies, InjectionToken][] =
  [
    ['unitOfWork', UNIT_OF_WORK],
    ['notices', IN_APP_NOTICE_REPOSITORY],
    ['backlog', OFFER_QUEUE_BACKLOG_REPOSITORY],
    ['catalogQueue', CATALOG_WORK_QUEUE_FACADE],
    ['settings', SETTINGS_FACADE],
    ['policy', NOTIFICATIONS_POLICY],
    ['ids', ID_GENERATOR],
    ['clock', CLOCK],
    ['identity', IDENTITY_FACADE],
    ['transport', MAIL_TRANSPORT],
    ['mailTexts', MAIL_TEXTS],
  ];

const SEO_INDEXING_MAIL_PORTS: readonly [keyof SeoIndexingMailDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['identity', IDENTITY_FACADE],
  ['transport', MAIL_TRANSPORT],
  ['mailTexts', MAIL_TEXTS],
  ['policy', NOTIFICATIONS_POLICY],
];

const CREDIT_SETTLED_MAIL_PORTS: readonly [keyof CreditSettledMailDependencies, InjectionToken][] =
  [
    ['unitOfWork', UNIT_OF_WORK],
    ['settlements', WALLET_SETTLEMENT_FACADE],
    ['identity', IDENTITY_FACADE],
    ['languages', LANGUAGES_FACADE],
    ['transport', MAIL_TRANSPORT],
    ['mailTexts', MAIL_TEXTS],
    ['policy', NOTIFICATIONS_POLICY],
  ];

/** The customer's mail about their settled store credit. */
const creditSettledMailProvider: FactoryProvider<SendCreditSettledMail> = {
  provide: SendCreditSettledMail,
  inject: [USE_CASE_GATE, ...CREDIT_SETTLED_MAIL_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendCreditSettledMail(
      gate,
      Object.fromEntries(
        CREDIT_SETTLED_MAIL_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as CreditSettledMailDependencies,
    ),
};

/** The customer's mail about store credit that an admin took back; it reads the same ports. */
const creditTakenBackMailProvider: FactoryProvider<SendCreditTakenBackMail> = {
  provide: SendCreditTakenBackMail,
  inject: [USE_CASE_GATE, ...CREDIT_SETTLED_MAIL_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendCreditTakenBackMail(
      gate,
      Object.fromEntries(
        CREDIT_SETTLED_MAIL_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as CreditTakenBackMailDependencies,
    ),
};

/** The senior admins' mail when the SEO indexing switch changes (SEO settings phase 3). */
const seoIndexingMailProvider: FactoryProvider<SendSeoIndexingChangedMail> = {
  provide: SendSeoIndexingChangedMail,
  inject: [USE_CASE_GATE, ...SEO_INDEXING_MAIL_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new SendSeoIndexingChangedMail(
      gate,
      Object.fromEntries(
        SEO_INDEXING_MAIL_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as SeoIndexingMailDependencies,
    ),
};

/** The Offer queue backlog alert (risk-based Offer approval, slice 8). */
const offerQueueBacklogProvider: FactoryProvider<RaiseOfferQueueBacklogAlert> = {
  provide: RaiseOfferQueueBacklogAlert,
  inject: [USE_CASE_GATE, ...OFFER_QUEUE_BACKLOG_PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new RaiseOfferQueueBacklogAlert(
      gate,
      Object.fromEntries(
        OFFER_QUEUE_BACKLOG_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as OfferQueueBacklogDependencies,
    ),
};

/**
 * Notifications (speed mode). So far one setting: the Market's support email address, seeded from
 * Market configuration and changeable by the platform admin; mail and the sign-in screens read it
 * from here later. Phase 6 package 1: the order emails (Q10), sent when `ordering.order-paid.v1`
 * arrives: the customer's "Order confirmation" and the sellers' "New order". In-app notices
 * (package 1): the sellers' "New order" notice under the panel bell, read per member, kept 90 days;
 * (package 3) the admins' review notices (certificate, product revision, seller file, held price);
 * (package 4) the sellers' other notices (stock, certificates, catalog, prices, access);
 * (reviews v2 phase 5) the buyers' notices about their own reviews, in the storefront account.
 * Personalization 1b: the marketing mail rule (consent from `legal`, sender, contact and
 * unsubscribe link; since marketing PR 5.3 also quiet hours, an identified sender and two mails a
 * week) and the one-click unsubscribe route. Personalization 1c: the abandoned-cart
 * email (the job `notifications.cart-reminders`, a marketing mail at about 4 and 24 hours idle).
 * Marketing PR 5.4: the welcome, coupon-ending and win-back emails (`notifications.automatic-mails`).
 * Panel sound phase 2: the sellers' phone notifications (Web Push) for a new order and a near
 * deadline, per device and only while the member may see orders; the admins are alerted when a push
 * service refuses our key or does not answer.
 * Marketing PR 6.2: the mail to buyers with points before a change of the points program takes something
 * away (`notifications.points-change-notices`).
 * Marketing plan PR 5.5: the devices a customer turned marketing notifications on for.
 * Seller sign-up PR 3.4: the two mails of a seller's first days after the approval.
 * Email texts plan PR 1.1: the texts of the emails, edited and published by an admin (ADR-0075).
 */
@Module({
  imports: [
    OrderingModule,
    CommissionPayoutsModule,
    CatalogModule,
    IdentityModule,
    LegalModule,
    ListsModule,
    MarketingModule,
    CartModule,
    CustomersModule,
    PromotionsModule,
    LoyaltyModule,
    SellersModule,
    SettingsModule,
    ReviewsModule,
    WalletModule,
  ],
  controllers: [
    AdminAutomaticMailsController,
    AdminMailDeliveryController,
    AdminMailTextsController,
    AdminNoticesController,
    AdminSupportContactController,
    CustomerNoticesController,
    PublicSupportContactController,
    SellerNoticesController,
    SellerPushController,
    SesMailEventsController,
    CustomerPushController,
    AdminPushDeliveryController,
    SupportMessageController,
    UnsubscribeController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('notifications'),
    PersistenceModule.auditTrailReaderFor('notifications'),
    PersistenceModule.outboxWriterFor('notifications'),
    registerEvents('notifications', NOTIFICATIONS_EVENTS),
    changeTrailProvider(),
    registerAuditActions('notifications', NOTIFICATIONS_AUDIT_ACTIONS),
    registerPermissions('notifications', NOTIFICATIONS_PERMISSIONS),
    registerStepUpActions('notifications', NOTIFICATIONS_STEP_UP_ACTIONS),
    ...notificationsProviders,
    ...[
      SetSupportContact,
      ViewSupportContact,
      ViewSupportContactHistory,
      ViewPublicSupportContact,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    {
      provide: SendSupportMessage,
      inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token), MAIL_TRANSPORT, MAIL_TEXTS],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
        new SendSupportMessage(gate, {
          ...Object.fromEntries(PORTS.map(([name], index) => [name, values[index]])),
          transport: values[PORTS.length],
          mailTexts: values[PORTS.length + 1],
        } as unknown as SupportMessageDependencies),
    },
    orderMailProvider(SendOrderConfirmationMail),
    orderMailProvider(SendSellerNewOrderMail),
    orderMailProvider(SendOrderShippedMail),
    orderMailProvider(SendItemUnavailableRefundMail),
    orderMailProvider(SendOrderReadyMail),
    orderMailProvider(SendOrderAcceptedMail),
    orderMailProvider(SendSellerOrderDisputedMail),
    // Accounting PR 3.1: which emails about an order went to its buyer.
    {
      provide: ListBuyerOrderMails,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, BUYER_ORDER_MAIL_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: OrderMailDependencies['unitOfWork'],
        orderMails: BuyerOrderMailRepository,
      ) => new ListBuyerOrderMails(gate, { unitOfWork, orderMails }),
    },
    {
      provide: NOTIFICATIONS_ORDER_MAILS_FACADE,
      inject: [ListBuyerOrderMails],
      useFactory: (list: ListBuyerOrderMails): OrderMailsFacade => ({
        buyerMailsOf: (context, orderId) => list.execute(context, { orderId }),
      }),
    },
    marketingProvider(ViewUnsubscribeLink),
    marketingProvider(UnsubscribeMarketingEmail),
    marketingProvider(ViewCampaignMailReadiness),
    marketingProvider(ViewCampaignMailReadinessSystem),
    marketingProvider(SendCampaignMailSample),
    marketingProvider(SendCampaignMail),
    {
      provide: CAMPAIGN_MAIL_REGISTRATION,
      inject: [
        CAMPAIGN_MAIL_REGISTRY,
        ViewCampaignMailReadiness,
        ViewCampaignMailReadinessSystem,
        SendCampaignMailSample,
        SendCampaignMail,
      ],
      useFactory: (
        registry: CampaignMailRegistry,
        view: ViewCampaignMailReadiness,
        viewSystem: ViewCampaignMailReadinessSystem,
        sample: SendCampaignMailSample,
        send: SendCampaignMail,
      ) => {
        registry.register(new NotificationsCampaignMailSender(view, viewSystem, sample, send));
        return true;
      },
    },
    campaignPushProvider(ViewCampaignPushReadiness),
    campaignPushProvider(ViewCampaignPushReadinessSystem),
    campaignPushProvider(ReadCustomersWithPushDevices),
    campaignPushProvider(SendCampaignPushSample),
    campaignPushProvider(SendCampaignPush),
    {
      provide: CAMPAIGN_PUSH_REGISTRATION,
      inject: [
        CAMPAIGN_PUSH_REGISTRY,
        ViewCampaignPushReadiness,
        ViewCampaignPushReadinessSystem,
        ReadCustomersWithPushDevices,
        SendCampaignPushSample,
        SendCampaignPush,
      ],
      useFactory: (
        registry: CampaignPushRegistry,
        view: ViewCampaignPushReadiness,
        viewSystem: ViewCampaignPushReadinessSystem,
        devices: ReadCustomersWithPushDevices,
        sample: SendCampaignPushSample,
        send: SendCampaignPush,
      ) => {
        registry.register(
          new NotificationsCampaignPushSender(view, viewSystem, devices, sample, send),
        );
        return true;
      },
    },
    cartReminderProvider,
    automaticMailProvider,
    pointsChangeProvider,
    commissionChangeProvider,
    termsNoticeProvider,
    pointsEndProvider,
    automaticMailAdminProvider(ViewAutomaticMails),
    automaticMailAdminProvider(SwitchAutomaticMail),
    automaticMailAdminProvider(ChangeAutomaticMailTimes),
    {
      provide: CHANGE_ACTOR_SOURCE,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade) => changeActorSourceOf(identity),
    },
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    registerLists('notifications', NOTIFICATIONS_LISTS),
    mailTextProvider(ListMailTexts),
    mailTextProvider(CountMailTexts),
    mailTextExportProvider,
    mailTextProvider(FindMailText),
    mailTextProvider(ViewMailText),
    mailTextProvider(ViewMailTextHistory),
    mailTextProvider(SaveMailTextDraft),
    mailTextProvider(DiscardMailTextDraft),
    mailTextProvider(PublishMailText),
    mailTextProvider(ReturnMailTexts),
    SubjectRateLimits,
    mailTextPreviewProvider(PreviewMailText),
    mailTextPreviewProvider(TestMailTexts),
    mailDeliveryProvider(ReceiveMailEvent),
    mailDeliveryProvider(FindMailBlock),
    mailDeliveryProvider(ReleaseMailBlock),
    mailDeliveryProvider(TestEmailSending),
    {
      provide: PurgeMailBlocks,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, MAIL_BLOCK_REPOSITORY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        blocks: MailBlockRepository,
        clock: Clock,
      ) => new PurgeMailBlocks(gate, { unitOfWork, blocks, clock }),
    },
    {
      provide: MAIL_TEXT_REVERTER,
      inject: MAIL_TEXT_PORTS.map(([, token]) => token),
      useFactory: (...values: unknown[]) => new MailTextReverter(mailTextPortsOf(values)),
    },
    NOTIFICATIONS_SYSTEM_CHANGES.reverter(
      MAIL_TEXT_SUBJECT_KIND,
      MAIL_TEXT_REVIEW_AREA,
      MAIL_TEXT_REVERTER,
    ),
    mailTextNoticeProvider,
    followMailTextProvider,
    {
      provide: PurgeMarketingMailSlots,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, MARKETING_MAIL_SLOT_REPOSITORY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        slots: MarketingMailSlotRepository,
        clock: Clock,
      ) => new PurgeMarketingMailSlots(gate, { unitOfWork, slots, clock }),
    },
    reviewRequestProvider,
    reviewHelpfulProvider,
    recordReviewRequestProvider,
    sellerFirstDaysProvider(RecordApprovedSeller),
    sellerFirstDaysProvider(SendFirstProductLiveMail),
    sellerFirstDaysProvider(SendNoProductReminders),
    sellerFirstDaysProvider(SendPayoutAccountReminderMail),
    sellerFirstDaysProvider(SendPayoutAccountChangedMail),
    offerQueueBacklogProvider,
    seoIndexingMailProvider,
    creditSettledMailProvider,
    registerSubscriptionsFrom(
      'notifications',
      [SendCreditSettledMail],
      (mail: SendCreditSettledMail) => creditSettledMailSubscriptions(mail),
    ),
    creditTakenBackMailProvider,
    registerSubscriptionsFrom(
      'notifications',
      [SendCreditTakenBackMail],
      (mail: SendCreditTakenBackMail) => creditTakenBackMailSubscriptions(mail),
    ),
    ...[
      RecordSellerOrderNotices,
      RecordAdminReviewNotice,
      RecordSellerNotice,
      RecordCustomerNotice,
      ListOwnNotices,
      CountOwnUnreadNotices,
      MarkOwnNoticesRead,
      PurgeExpiredNotices,
    ].map((type) =>
      inAppNoticeProvider(
        type as new (gate: UseCaseGate, deps: InAppNoticeDependencies) => unknown,
      ),
    ),
    ...[
      ListOwnPushDevices,
      TurnOnPushDevice,
      TurnOffPushDevice,
      SendOrderPush,
      DropPushDevicesWithoutAccess,
      PurgeExpiredPushDevices,
      RaisePushDeliveryAlert,
      ViewPushDelivery,
    ].map((type) =>
      pushDeviceProvider(type as new (gate: UseCaseGate, deps: PushDeviceDependencies) => unknown),
    ),
    ...[
      ListOwnCustomerPushDevices,
      TurnOnCustomerPushDevice,
      ConfirmCustomerPushDevice,
      TurnOffCustomerPushDevice,
      StopOwnCustomerPush,
    ].map((type) =>
      customerPushProvider(
        type as new (gate: UseCaseGate, deps: CustomerPushDependencies) => unknown,
      ),
    ),
    registerSubscriptionsFrom('notifications', [SendOrderPush], (push: SendOrderPush) =>
      orderPushSubscriptions(push),
    ),
    registerSubscriptionsFrom(
      'notifications',
      [DropPushDevicesWithoutAccess],
      (drop: DropPushDevicesWithoutAccess) => pushAccessSubscriptions(drop),
    ),
    registerSubscriptionsFrom(
      'notifications',
      [
        SendOrderConfirmationMail,
        SendSellerNewOrderMail,
        SendOrderShippedMail,
        SendItemUnavailableRefundMail,
        SendOrderReadyMail,
        SendOrderAcceptedMail,
      ],
      (
        confirmation: SendOrderConfirmationMail,
        sellerNewOrder: SendSellerNewOrderMail,
        shipped: SendOrderShippedMail,
        unavailable: SendItemUnavailableRefundMail,
        ready: SendOrderReadyMail,
        accepted: SendOrderAcceptedMail,
      ) =>
        orderMailSubscriptions(confirmation, sellerNewOrder, shipped, unavailable, ready, accepted),
    ),
    registerSubscriptionsFrom(
      'notifications',
      [RecordSellerOrderNotices, RecordAdminReviewNotice, RecordSellerNotice],
      (
        sellerOrders: RecordSellerOrderNotices,
        adminReviews: RecordAdminReviewNotice,
        sellerNotices: RecordSellerNotice,
      ) => inAppNoticeSubscriptions(sellerOrders, adminReviews, sellerNotices),
    ),
    // Package 8b: a disputed payment puts a seller order on hold (D8).
    registerSubscriptionsFrom(
      'notifications',
      [RecordSellerNotice, SendSellerOrderDisputedMail],
      (notice: RecordSellerNotice, mail: SendSellerOrderDisputedMail) =>
        disputeNoticeSubscriptions(notice, mail),
    ),
    // Seller accept flow, acceptance reminder: "Answer soon" when an unanswered order's deadline is close.
    registerSubscriptionsFrom('notifications', [RecordSellerNotice], (notice: RecordSellerNotice) =>
      acceptanceReminderNoticeSubscriptions(notice),
    ),
    // Package 6d: a change of payout terms, a reinstated seller whose payouts stay on hold.
    registerSubscriptionsFrom(
      'notifications',
      [RecordSellerNotice, RecordAdminReviewNotice],
      (sellerNotice: RecordSellerNotice, adminNotice: RecordAdminReviewNotice) =>
        payoutNoticeSubscriptions(sellerNotice, adminNotice),
    ),
    // Buyer reviews, package 4b: a visible, hidden or restored review, a delivery problem, a held
    // or reported review. Ids and the star count only.
    registerSubscriptionsFrom(
      'notifications',
      [RecordSellerNotice, RecordAdminReviewNotice],
      (sellerNotice: RecordSellerNotice, adminNotice: RecordAdminReviewNotice) =>
        reviewNoticeSubscriptions(sellerNotice, adminNotice),
    ),
    // Reviews v2 phase 5: what happened to the buyer's own review, in the buyer's account.
    registerSubscriptionsFrom(
      'notifications',
      [RecordCustomerNotice],
      (notice: RecordCustomerNotice) => customerReviewNoticeSubscriptions(notice),
    ),
    // System requests: an open request past its review date (reminder for its area's reviewers).
    registerSubscriptionsFrom(
      'notifications',
      [RecordAdminReviewNotice],
      (adminNotice: RecordAdminReviewNotice) => systemRequestNoticeSubscriptions(adminNotice),
    ),
    // SEO settings phase 3: the senior admins are mailed when the indexing switch changes.
    registerSubscriptionsFrom(
      'notifications',
      [SendSeoIndexingChangedMail],
      (mail: SendSeoIndexingChangedMail) => seoIndexingMailSubscriptions(mail),
    ),
    // Email texts plan PR 1.1: the publishers are told when the text of an email changes.
    registerSubscriptionsFrom(
      'notifications',
      [SendMailTextNotice, RecordAdminReviewNotice, FollowMailText],
      (mail: SendMailTextNotice, notice: RecordAdminReviewNotice, follow: FollowMailText) =>
        mailTextSubscriptions(mail, notice, follow),
    ),
    // Reviews v2 phase 5: a delivered seller order is kept for the "How was your order?" mail.
    registerSubscriptionsFrom(
      'notifications',
      [RecordReviewRequest],
      (record: RecordReviewRequest) => reviewRequestSubscriptions(record),
    ),
    // Seller sign-up PR 3.4: an approval is kept, and the first product on sale is told once.
    registerSubscriptionsFrom(
      'notifications',
      [RecordApprovedSeller, SendFirstProductLiveMail],
      (record: RecordApprovedSeller, live: SendFirstProductLiveMail) =>
        sellerFirstDaysSubscriptions(record, live),
    ),
    // Accounting 2.2: an admin asked a seller to finish the payout account.
    registerSubscriptionsFrom(
      'notifications',
      [SendPayoutAccountReminderMail],
      (mail: SendPayoutAccountReminderMail) => payoutAccountReminderSubscriptions(mail),
    ),
    // Condition HP-2: the owner hears of every change of the payout account, the admins of a "this
    // wasn't me".
    registerSubscriptionsFrom(
      'notifications',
      [SendPayoutAccountChangedMail, RecordAdminReviewNotice],
      (mail: SendPayoutAccountChangedMail, adminNotice: RecordAdminReviewNotice) =>
        payoutAccountChangeSubscriptions(mail, adminNotice),
    ),
    registerJobsFrom(
      'notifications',
      [
        PurgeExpiredNotices,
        SendCartReminders,
        RaiseOfferQueueBacklogAlert,
        SendReviewRequests,
        SendReviewHelpfulNotices,
        PurgeExpiredPushDevices,
        RaisePushDeliveryAlert,
        PurgeMarketingMailSlots,
        SendAutomaticMails,
        SendNoProductReminders,
        SendPointsChangeNotices,
        SendCommissionChangeNotices,
        SendPointsEndReminders,
        SendTermsNotices,
        FollowMailText,
        PurgeMailBlocks,
      ],
      (
        purge: PurgeExpiredNotices,
        cartReminders: SendCartReminders,
        backlogAlert: RaiseOfferQueueBacklogAlert,
        reviewRequests: SendReviewRequests,
        reviewHelpful: SendReviewHelpfulNotices,
        purgePush: PurgeExpiredPushDevices,
        pushDeliveryAlert: RaisePushDeliveryAlert,
        purgeMarketingSlots: PurgeMarketingMailSlots,
        automaticMails: SendAutomaticMails,
        noProduct: SendNoProductReminders,
        pointsChanges: SendPointsChangeNotices,
        commissionChanges: SendCommissionChangeNotices,
        pointsEnd: SendPointsEndReminders,
        termsNotices: SendTermsNotices,
        followTexts: FollowMailText,
        purgeBlocks: PurgeMailBlocks,
      ) => [
        purgeExpiredNoticesJob(purge),
        sendCartRemindersJob(cartReminders),
        raiseOfferQueueBacklogAlertJob(backlogAlert),
        sendReviewRequestsJob(reviewRequests),
        sendReviewHelpfulNoticesJob(reviewHelpful),
        purgeExpiredPushDevicesJob(purgePush),
        raisePushDeliveryAlertJob(pushDeliveryAlert),
        purgeMarketingMailSlotsJob(purgeMarketingSlots),
        sendAutomaticMailsJob(automaticMails),
        sellerFirstDaysJob(noProduct),
        sendPointsChangeNoticesJob(pointsChanges),
        sendCommissionChangeNoticesJob(commissionChanges),
        sendPointsEndRemindersJob(pointsEnd),
        sendTermsNoticesJob(termsNotices),
        followMailTextsJob(followTexts),
        purgeMailBlocksJob(purgeBlocks),
      ],
    ),
    {
      provide: SUPPORT_CONTACT_FACADE,
      inject: [ViewPublicSupportContact],
      useFactory: (view: ViewPublicSupportContact) => new SupportContactFacadeImplementation(view),
    },
    // Customers management phase 2b: the reminders one customer was sent, for the customer page.
    {
      provide: AdminCustomerCartReminders,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CART_REMINDER_REPOSITORY],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reminders: CartReminderRepository) =>
        new AdminCustomerCartReminders(gate, { unitOfWork, reminders }),
    },
    {
      provide: CUSTOMER_REMINDERS_FACADE,
      inject: [AdminCustomerCartReminders],
      useFactory: (reminders: AdminCustomerCartReminders) =>
        new CustomerRemindersFacadeImplementation(reminders),
    },
  ],
  exports: [SUPPORT_CONTACT_FACADE, CUSTOMER_REMINDERS_FACADE, NOTIFICATIONS_ORDER_MAILS_FACADE],
})
export class NotificationsModule {}
