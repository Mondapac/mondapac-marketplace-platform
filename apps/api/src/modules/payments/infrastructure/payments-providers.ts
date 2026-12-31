import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { ACCOUNT_FEE_STORE, type AccountFeeStore } from '../application/ports/account-fee-store';
import {
  STRIPE_ACCOUNT_FEE_READER,
  type StripeAccountFeeReader,
} from '../application/ports/stripe-account-fee-reader';
import { PrismaAccountFeeStore } from './prisma-account-fee-store';
import { CLOCK } from '../../../platform/clock/clock.module';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  PAYMENTS_WORK_QUEUE_COUNT_READER,
  type PaymentsWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { PrismaPaymentsWorkQueueCountReader } from './prisma-work-queue-count.reader';
import {
  CONNECTED_ACCOUNT_STORE,
  type ConnectedAccountStore,
} from '../application/ports/connected-account-store';
import { CONNECT_GATEWAY, type ConnectGateway } from '../application/ports/connect-gateway';
import {
  PAYOUT_ACCOUNT_FINGERPRINTS,
  type PayoutAccountFingerprints,
} from '../application/ports/payout-account-fingerprints';
import { DISPUTE_STORE, type DisputeStore } from '../application/ports/dispute-store';
import {
  EXTERNAL_ACCOUNT_KEYRING,
  type ExternalAccountKeyring,
} from '../application/ports/external-account-keyring';
import { FEE_STORE, type FeeStore } from '../application/ports/fee-store';
import { PAYMENTS_POLICY, type PaymentsPolicy } from '../application/ports/payments-policy';
import {
  STRIPE_DISPUTE_READER,
  type StripeDisputeReader,
} from '../application/ports/stripe-dispute-reader';
import { STRIPE_EVENT_INBOX, type StripeEventInbox } from '../application/ports/stripe-event-inbox';
import {
  STRIPE_INTENT_READER,
  type StripeIntentReader,
} from '../application/ports/stripe-intent-reader';
import {
  STRIPE_MONEY_READER,
  type StripeMoneyReader,
} from '../application/ports/stripe-money-reader';
import { STRIPE_SIGNATURE, type StripeSignature } from '../application/ports/stripe-signature';
import {
  STRIPE_TRANSFER_GATEWAY,
  type StripeTransferGateway,
} from '../application/ports/transfer-gateway';
import {
  TRANSFER_PERMIT_STORE,
  type TransferPermitStore,
} from '../application/ports/transfer-permit-store';
import { TRANSFER_STORE, type TransferStore } from '../application/ports/transfer-store';
import {
  CONNECTED_ACCOUNT_LIST_READER,
  type ConnectedAccountListReader,
} from '../application/ports/connected-account-list.reader';
import { SELLER_NAMES, type SellerNames } from '../application/ports/seller-names';
import { ADMIN_NAMES, type AdminNames } from '../application/ports/admin-names';
import {
  STRIPE_EVENT_LIST_STORE,
  type StripeEventListStore,
} from '../application/ports/stripe-event-list.store';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { SHEET_WRITER, ExceljsSheetWriter, type SheetWriter } from '../../../platform/list-export';
import { CONNECTIONS, type Connections } from '../../../platform/connections/connections';
import { stripeKeysFrom } from '../../../platform/stripe/stripe-keys';
import { STRIPE_LIVE_MODE } from '../../../platform/config/stripe-mode';
import {
  PAYOUT_ACCOUNT_REMINDER_STORE,
  type PayoutAccountReminderStore,
} from '../application/ports/payout-account-reminder-store';
import { FOLLOW_UP_LIMITS_PORT, type FollowUpLimits } from '../application/ports/follow-up-limits';
import { SELLER_STANDING, type SellerStanding } from '../application/ports/seller-standing';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { PrismaPayoutAccountReminderStore } from './prisma-payout-account-reminder-store';
import {
  PAYOUT_ACCOUNT_REPORT_STORE,
  type PayoutAccountReportStore,
} from '../application/ports/payout-account-report-store';
import { PrismaPayoutAccountReportStore } from './prisma-payout-account-report-store';
import { SellersSellerStanding } from './sellers-seller-standing';
import { SubjectFollowUpLimits } from './subject-follow-up-limits';
import { ConfigPaymentsPolicy } from './config-payments-policy';
import { PrismaConnectedAccountListReader } from './prisma-connected-account-list.reader';
import { SellersSellerNames } from './sellers-seller-names';
import { PrismaConnectedAccountStore } from './prisma-connected-account-store';
import { IdentityAdminNames } from './identity-admin-names';
import { HmacExternalAccountKeyring } from './hmac-external-account-keyring';
import { PrismaDisputeStore } from './prisma-dispute-store';
import { PrismaFeeStore } from './prisma-fee-store';
import { PrismaStripeEventInbox } from './prisma-stripe-event-inbox';
import { PrismaStripeEventListStore } from './prisma-stripe-event-list.store';
import { PrismaTransferPermitStore } from './prisma-transfer-permit-store';
import { PrismaTransferStore } from './prisma-transfer-store';
import { StripeConnectGateway } from './stripe-connect-gateway';
import { StripeDisputeApiReader } from './stripe-dispute-reader';
import { StripePaymentIntentReader } from './stripe-intent-reader';
import { StripeMoneyApiReader } from './stripe-money-reader';
import { StripeTransferApiGateway } from './stripe-transfer-gateway';
import { savedSigningSecrets, StripeWebhookSignature } from './stripe-webhook-signature';

/** Binds the ports of payments. Only this layer may reach `PrismaService` and the Stripe secrets. */
export const paymentsProviders: readonly FactoryProvider[] = [
  {
    provide: STRIPE_LIVE_MODE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): boolean => config.stripeLiveMode,
  },
  {
    provide: PAYMENTS_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PaymentsWorkQueueCountReader =>
      new PrismaPaymentsWorkQueueCountReader(prisma),
  },
  {
    provide: STRIPE_EVENT_INBOX,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StripeEventInbox => new PrismaStripeEventInbox(prisma),
  },
  {
    provide: STRIPE_EVENT_LIST_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StripeEventListStore =>
      new PrismaStripeEventListStore(prisma),
  },
  {
    provide: ADMIN_NAMES,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): AdminNames => new IdentityAdminNames(identity),
  },
  {
    provide: STRIPE_SIGNATURE,
    inject: [CONNECTIONS, CLOCK],
    useFactory: (connections: Connections, clock: Clock): StripeSignature =>
      new StripeWebhookSignature(savedSigningSecrets(connections), clock),
  },
  {
    provide: STRIPE_INTENT_READER,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): StripeIntentReader =>
      new StripePaymentIntentReader(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: STRIPE_MONEY_READER,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): StripeMoneyReader =>
      new StripeMoneyApiReader(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: STRIPE_ACCOUNT_FEE_READER,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): StripeAccountFeeReader =>
      new StripeMoneyApiReader(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: ACCOUNT_FEE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AccountFeeStore => new PrismaAccountFeeStore(prisma),
  },
  {
    provide: STRIPE_DISPUTE_READER,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): StripeDisputeReader =>
      new StripeDisputeApiReader(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: DISPUTE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DisputeStore => new PrismaDisputeStore(prisma),
  },
  {
    provide: FEE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FeeStore => new PrismaFeeStore(prisma),
  },
  {
    provide: CONNECTED_ACCOUNT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ConnectedAccountStore =>
      new PrismaConnectedAccountStore(prisma),
  },
  {
    provide: CONNECTED_ACCOUNT_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ConnectedAccountListReader =>
      new PrismaConnectedAccountListReader(prisma),
  },
  {
    provide: SELLER_NAMES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerNames => new SellersSellerNames(sellers),
  },
  {
    provide: SELLER_STANDING,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerStanding => new SellersSellerStanding(sellers),
  },
  {
    provide: FOLLOW_UP_LIMITS_PORT,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): FollowUpLimits =>
      new SubjectFollowUpLimits(counters),
  },
  {
    provide: PAYOUT_ACCOUNT_REMINDER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutAccountReminderStore =>
      new PrismaPayoutAccountReminderStore(prisma),
  },
  {
    provide: PAYOUT_ACCOUNT_REPORT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutAccountReportStore =>
      new PrismaPayoutAccountReportStore(prisma),
  },
  {
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: CONNECT_GATEWAY,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): ConnectGateway =>
      new StripeConnectGateway(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: PAYOUT_ACCOUNT_FINGERPRINTS,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): PayoutAccountFingerprints =>
      new StripeConnectGateway(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: TRANSFER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TransferStore => new PrismaTransferStore(prisma),
  },
  {
    provide: TRANSFER_PERMIT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TransferPermitStore =>
      new PrismaTransferPermitStore(prisma),
  },
  {
    provide: STRIPE_TRANSFER_GATEWAY,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): StripeTransferGateway =>
      new StripeTransferApiGateway(stripeKeysFrom(connections, config).secretKey),
  },
  {
    provide: EXTERNAL_ACCOUNT_KEYRING,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): ExternalAccountKeyring =>
      new HmacExternalAccountKeyring(
        config.externalAccountHmac.keys,
        config.externalAccountHmac.currentVersion,
      ),
  },
  {
    provide: PAYMENTS_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PaymentsPolicy => new ConfigPaymentsPolicy(markets),
  },
];
