import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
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
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { SHEET_WRITER, ExceljsSheetWriter, type SheetWriter } from '../../../platform/list-export';
import {
  PAYOUT_ACCOUNT_REMINDER_STORE,
  type PayoutAccountReminderStore,
} from '../application/ports/payout-account-reminder-store';
import { FOLLOW_UP_LIMITS_PORT, type FollowUpLimits } from '../application/ports/follow-up-limits';
import { SELLER_STANDING, type SellerStanding } from '../application/ports/seller-standing';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { PrismaPayoutAccountReminderStore } from './prisma-payout-account-reminder-store';
import { SellersSellerStanding } from './sellers-seller-standing';
import { SubjectFollowUpLimits } from './subject-follow-up-limits';
import { ConfigPaymentsPolicy } from './config-payments-policy';
import { PrismaConnectedAccountListReader } from './prisma-connected-account-list.reader';
import { SellersSellerNames } from './sellers-seller-names';
import { PrismaConnectedAccountStore } from './prisma-connected-account-store';
import { HmacExternalAccountKeyring } from './hmac-external-account-keyring';
import { PrismaDisputeStore } from './prisma-dispute-store';
import { PrismaFeeStore } from './prisma-fee-store';
import { PrismaStripeEventInbox } from './prisma-stripe-event-inbox';
import { PrismaTransferPermitStore } from './prisma-transfer-permit-store';
import { PrismaTransferStore } from './prisma-transfer-store';
import { StripeConnectGateway } from './stripe-connect-gateway';
import { StripeDisputeApiReader } from './stripe-dispute-reader';
import { StripePaymentIntentReader } from './stripe-intent-reader';
import { StripeMoneyApiReader } from './stripe-money-reader';
import { StripeTransferApiGateway } from './stripe-transfer-gateway';
import { StripeWebhookSignature } from './stripe-webhook-signature';

/** Binds the ports of payments. Only this layer may reach `PrismaService` and the Stripe secrets. */
export const paymentsProviders: readonly FactoryProvider[] = [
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
    provide: STRIPE_SIGNATURE,
    inject: [APP_CONFIG, CLOCK],
    useFactory: (config: AppConfig, clock: Clock): StripeSignature =>
      new StripeWebhookSignature(
        config.stripeWebhookSecrets,
        clock,
        config.stripeConnectWebhookSecrets,
      ),
  },
  {
    provide: STRIPE_INTENT_READER,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): StripeIntentReader =>
      new StripePaymentIntentReader(config.stripeSecretKey),
  },
  {
    provide: STRIPE_MONEY_READER,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): StripeMoneyReader =>
      new StripeMoneyApiReader(config.stripeSecretKey),
  },
  {
    provide: STRIPE_DISPUTE_READER,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): StripeDisputeReader =>
      new StripeDisputeApiReader(config.stripeSecretKey),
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
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: CONNECT_GATEWAY,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): ConnectGateway =>
      new StripeConnectGateway(config.stripeSecretKey),
  },
  {
    provide: PAYOUT_ACCOUNT_FINGERPRINTS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): PayoutAccountFingerprints =>
      new StripeConnectGateway(config.stripeSecretKey),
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
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): StripeTransferGateway =>
      new StripeTransferApiGateway(config.stripeSecretKey),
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
