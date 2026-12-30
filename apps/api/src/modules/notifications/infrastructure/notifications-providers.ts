import {
  REVIEW_HELPFUL_NOTICE_REPOSITORY,
  type ReviewHelpfulNoticeRepository,
} from '../application/ports/review-helpful-notice.repository';
import { PrismaReviewHelpfulNoticeRepository } from './prisma-review-helpful-notice.repository';
import type { FactoryProvider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import {
  LEGAL_TOPIC_GATE,
  type LegalTopicGate,
} from '../../../platform/market-config/legal-topics';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  NOTIFICATIONS_POLICY,
  type NotificationsPolicy,
} from '../application/ports/notifications-policy';
import {
  CART_REMINDER_REPOSITORY,
  type CartReminderRepository,
} from '../application/ports/cart-reminder.repository';
import {
  REVIEW_REQUEST_REPOSITORY,
  type ReviewRequestRepository,
} from '../application/ports/review-request.repository';
import {
  TERMS_NOTICE_REPOSITORY,
  type TermsNoticeRepository,
} from '../application/ports/terms-notice.repository';
import {
  POINTS_CHANGE_NOTICE_REPOSITORY,
  type PointsChangeNoticeRepository,
} from '../application/ports/points-change-notice.repository';
import {
  POINTS_END_REMINDER_REPOSITORY,
  type PointsEndReminderRepository,
} from '../application/ports/points-end-reminder.repository';
import { PrismaPointsEndReminderRepository } from './prisma-points-end-reminder.repository';
import {
  COMMISSION_CHANGE_NOTICE_REPOSITORY,
  type CommissionChangeNoticeRepository,
} from '../application/ports/commission-change-notice.repository';
import { PrismaCommissionChangeNoticeRepository } from './prisma-commission-change-notice.repository';
import { PrismaTermsNoticeRepository } from './prisma-terms-notice.repository';
import {
  BUYER_ORDER_MAIL_REPOSITORY,
  type BuyerOrderMailRepository,
} from '../application/ports/buyer-order-mail.repository';
import { PrismaBuyerOrderMailRepository } from './prisma-buyer-order-mail.repository';
import { PrismaPointsChangeNoticeRepository } from './prisma-points-change-notice.repository';
import {
  AUTOMATIC_MAIL_REPOSITORY,
  type AutomaticMailRepository,
} from '../application/ports/automatic-mail.repository';
import {
  MAIL_TEXT_ADMIN_REPOSITORY,
  type MailTextAdminRepository,
} from '../application/ports/mail-text-admin.repository';
import {
  MARKETING_MAIL_SLOT_REPOSITORY,
  type MarketingMailSlotRepository,
} from '../application/ports/marketing-mail-slot.repository';
import {
  IN_APP_NOTICE_REPOSITORY,
  type InAppNoticeRepository,
} from '../application/ports/in-app-notice.repository';
import {
  OFFER_QUEUE_BACKLOG_REPOSITORY,
  type OfferQueueBacklogRepository,
} from '../application/ports/offer-queue-backlog.repository';
import {
  SUPPORT_CONTACT_REPOSITORY,
  type SupportContactRepository,
} from '../application/ports/support-contact.repository';
import {
  NOTIFICATIONS_SECRET,
  UNSUBSCRIBE_TOKENS,
  type UnsubscribeTokens,
} from '../application/ports/unsubscribe-tokens';
import { SUBJECT_KEY_SERVICE } from '../../../platform/subject-keys/subject-key-service';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import {
  PUSH_DEVICE_REPOSITORY,
  PUSH_SUBSCRIPTION_SEALER,
  PUSH_TRANSPORT,
  type PushDeviceRepository,
  type PushSubscriptionSealer,
  type PushTransport,
} from '../application/ports/push-devices';
import {
  PUSH_DELIVERY_REPOSITORY,
  type PushDeliveryRepository,
} from '../application/ports/push-delivery.repository';
import {
  CUSTOMER_PUSH_DEVICE_REPOSITORY,
  type CustomerPushDeviceRepository,
} from '../application/ports/customer-push-devices';
import { PrismaCustomerPushDeviceRepository } from './prisma-customer-push-device.repository';
import { PrismaPushDeliveryRepository } from './prisma-push-delivery.repository';
import { PrismaPushDeviceRepository } from './prisma-push-device.repository';
import { SubjectKeyPushSubscriptionSealer } from './subject-key-push-subscription-sealer';
import { WebPushTransport } from './web-push-transport';
import {
  MAIL_TEXT_REPOSITORY,
  type MailTextRepository,
} from '../application/ports/mail-text.repository';
import { PrismaMailTextRepository } from './prisma-mail-text.repository';
import { MAIL_TEST_LIMIT, type MailTestLimit } from '../application/ports/mail-test-limit';
import { SubjectMailTestLimit } from './subject-mail-test-limit';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  MARKETING_MAIL_RULES,
  type MarketingMailRules,
} from '../application/ports/marketing-mail-rules';
import { FacadeMarketingMailRules } from './facade-marketing-mail-rules';
import {
  MAIL_DELIVERY_LIMITS,
  type MailDeliveryLimits,
} from '../application/ports/mail-delivery-limits';
import {
  MAIL_ADDRESS_MARKS,
  MAIL_BLOCK_REPOSITORY,
  type MailAddressMarks,
  type MailBlockRepository,
} from '../application/ports/mail-block.repository';
import { MAIL_EVENT_SOURCE, type MailEventSource } from '../application/ports/mail-event-source';
import { HmacMailAddressMarks } from './hmac-mail-address-marks';
import { PrismaMailBlockRepository } from './prisma-mail-block.repository';
import { SnsMailEventSource } from './sns-mail-event-source';
import { SubjectMailDeliveryLimits } from './subject-mail-delivery-limits';
import { ConfigNotificationsPolicy } from './config-notifications-policy';
import { HmacUnsubscribeTokens, localNotificationsSecret } from './hmac-unsubscribe-tokens';
import { PrismaMailTextAdminRepository } from './prisma-mail-text-admin.repository';
import { PrismaAutomaticMailRepository } from './prisma-automatic-mail.repository';
import { PrismaCartReminderRepository } from './prisma-cart-reminder.repository';
import { PrismaInAppNoticeRepository } from './prisma-in-app-notice.repository';
import { PrismaMarketingMailSlotRepository } from './prisma-marketing-mail-slot.repository';
import { PrismaReviewRequestRepository } from './prisma-review-request.repository';
import {
  SELLER_FIRST_DAYS_REPOSITORY,
  type SellerFirstDaysRepository,
} from '../application/ports/seller-first-days.repository';
import { PrismaSellerFirstDaysRepository } from './prisma-seller-first-days.repository';
import { PrismaOfferQueueBacklogRepository } from './prisma-offer-queue-backlog.repository';
import { PrismaSupportContactRepository } from './prisma-support-contact.repository';

/** The edited mail texts, apart from the rest: `MailTextStoreModule` binds them for `platform/mail`. */
export const mailTextRepositoryProvider: FactoryProvider<MailTextRepository> = {
  provide: MAIL_TEXT_REPOSITORY,
  inject: [PrismaService],
  useFactory: (prisma: PrismaService) => new PrismaMailTextRepository(prisma),
};

/** The blocked addresses and their marks: `platform/mail` asks for them before `NotificationsModule` exists. */
export const mailBlockProviders: readonly FactoryProvider[] = [
  {
    provide: MAIL_BLOCK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MailBlockRepository =>
      new PrismaMailBlockRepository(prisma),
  },
  {
    provide: MAIL_ADDRESS_MARKS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): MailAddressMarks =>
      new HmacMailAddressMarks(config.mailSes?.blockKeys ?? null),
  },
];

/** Binds the ports of notifications. Only this layer may reach `PrismaService` and the secret. */
export const notificationsProviders: readonly FactoryProvider[] = [
  ...mailBlockProviders,
  {
    provide: MAIL_EVENT_SOURCE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): MailEventSource => new SnsMailEventSource(config.mailSes),
  },
  {
    provide: MAIL_DELIVERY_LIMITS,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): MailDeliveryLimits =>
      new SubjectMailDeliveryLimits(counters),
  },
  {
    provide: SUPPORT_CONTACT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SupportContactRepository =>
      new PrismaSupportContactRepository(prisma),
  },
  {
    provide: IN_APP_NOTICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): InAppNoticeRepository =>
      new PrismaInAppNoticeRepository(prisma),
  },
  {
    provide: CART_REMINDER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CartReminderRepository =>
      new PrismaCartReminderRepository(prisma),
  },
  {
    provide: MARKETING_MAIL_SLOT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketingMailSlotRepository =>
      new PrismaMarketingMailSlotRepository(prisma),
  },
  {
    provide: AUTOMATIC_MAIL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AutomaticMailRepository =>
      new PrismaAutomaticMailRepository(prisma),
  },
  {
    provide: MAIL_TEXT_ADMIN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MailTextAdminRepository =>
      new PrismaMailTextAdminRepository(prisma),
  },
  {
    provide: MAIL_TEST_LIMIT,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): MailTestLimit => new SubjectMailTestLimit(counters),
  },
  {
    provide: BUYER_ORDER_MAIL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BuyerOrderMailRepository =>
      new PrismaBuyerOrderMailRepository(prisma),
  },
  {
    provide: COMMISSION_CHANGE_NOTICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionChangeNoticeRepository =>
      new PrismaCommissionChangeNoticeRepository(prisma),
  },
  {
    provide: POINTS_CHANGE_NOTICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PointsChangeNoticeRepository =>
      new PrismaPointsChangeNoticeRepository(prisma),
  },
  {
    provide: TERMS_NOTICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TermsNoticeRepository =>
      new PrismaTermsNoticeRepository(prisma),
  },
  {
    provide: POINTS_END_REMINDER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PointsEndReminderRepository =>
      new PrismaPointsEndReminderRepository(prisma),
  },
  {
    provide: REVIEW_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewRequestRepository =>
      new PrismaReviewRequestRepository(prisma),
  },
  {
    provide: SELLER_FIRST_DAYS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerFirstDaysRepository =>
      new PrismaSellerFirstDaysRepository(prisma),
  },
  {
    provide: REVIEW_HELPFUL_NOTICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewHelpfulNoticeRepository =>
      new PrismaReviewHelpfulNoticeRepository(prisma),
  },
  {
    provide: OFFER_QUEUE_BACKLOG_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferQueueBacklogRepository =>
      new PrismaOfferQueueBacklogRepository(prisma),
  },
  {
    provide: PUSH_DEVICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PushDeviceRepository =>
      new PrismaPushDeviceRepository(prisma),
  },
  {
    provide: CUSTOMER_PUSH_DEVICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CustomerPushDeviceRepository =>
      new PrismaCustomerPushDeviceRepository(prisma),
  },
  {
    provide: PUSH_DELIVERY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PushDeliveryRepository =>
      new PrismaPushDeliveryRepository(prisma),
  },
  {
    provide: PUSH_SUBSCRIPTION_SEALER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): PushSubscriptionSealer =>
      new SubjectKeyPushSubscriptionSealer(keys),
  },
  {
    provide: PUSH_TRANSPORT,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): PushTransport => new WebPushTransport(config.webPush),
  },
  {
    provide: MARKETING_MAIL_RULES,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): MarketingMailRules =>
      new FacadeMarketingMailRules(settings),
  },
  {
    provide: NOTIFICATIONS_POLICY,
    inject: [MarketRegistry, LEGAL_TOPIC_GATE],
    useFactory: (markets: MarketRegistry, legalTopics: LegalTopicGate): NotificationsPolicy =>
      new ConfigNotificationsPolicy(markets, legalTopics),
  },
  {
    // The local stand-in of the notifications stack secret refuses production (K1).
    provide: NOTIFICATIONS_SECRET,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): Uint8Array => localNotificationsSecret(config),
  },
  {
    provide: UNSUBSCRIBE_TOKENS,
    inject: [NOTIFICATIONS_SECRET],
    useFactory: (secret: Uint8Array): UnsubscribeTokens => new HmacUnsubscribeTokens(secret),
  },
];
