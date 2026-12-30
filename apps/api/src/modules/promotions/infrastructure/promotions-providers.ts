import type { FactoryProvider } from '@nestjs/common';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { CATALOG_FACADE, type CatalogFacade } from '../../catalog';
import { CERTIFICATION_FACADE, type CertificationFacade } from '../../certification';
import {
  COMMISSION_PAYOUTS_FACADE,
  COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
  type CommissionPayoutsFacade,
  type CommissionPayoutsGeneralRateFacade,
} from '../../commission-payouts';
import {
  CUSTOMERS_CHECKOUT_FACADE,
  CUSTOMERS_READ_FACADE,
  type CustomersCheckoutFacade,
  type CustomersReadFacade,
} from '../../customers';
import { LOYALTY_INVITES_FACADE, type LoyaltyInvitesFacade } from '../../loyalty';
import { ENGAGEMENT_FACADE, type EngagementFacade } from '../../engagement';
import { FacadeStoreFollows } from './facade-store-follows';
import {
  FacadeCustomerGroupMembership,
  FacadeExclusiveCustomers,
  FacadeCustomerOrderHistory,
} from './facade-customer-order-history';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { STEP_UP_CONSUMER, type StepUpProofConsumer } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { limitAdminNames } from '../../../platform/dated-limits';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { promotionLimitEntry } from '../application/promotion-limit-audit';
import {
  PROMOTION_LIMIT_ADMIN,
  type PromotionLimitDependencies,
} from '../application/ports/promotion-limit-admin';
import { PROMOTIONS_LIMIT_STEP_UPS } from '../contracts/step-up';
import { PROMOTION_LIMITS, promotionLimitConflict } from '../domain/promotion-limits';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { PRICING_FACADE, type PricingFacade } from '../../pricing';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { WAS_PRICE_RULES, type WasPriceRules } from '../application/ports/was-price-rules';
import { FacadeWasPriceRules } from './facade-was-price-rules';
import { STOREFRONT_FACADE, type StorefrontFacade } from '../../storefront';
import { TAX_FACADE, type TaxFacade } from '../../tax';
import {
  WALLET_FACADE,
  WALLET_SETTLEMENT_FACADE,
  type WalletFacade,
  type WalletSettlementFacade,
} from '../../wallet';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { BATCH_CODE_CRYPTO, type BatchCodeCrypto } from '../application/ports/batch-code-crypto';
import {
  BATCH_CODE_REPOSITORY,
  type BatchCodeRepository,
} from '../application/ports/batch-code.repository';
import {
  CREDIT_REPOSITORY,
  REFERRAL_REPOSITORY,
  type CreditRepository,
  type ReferralRepository,
} from '../application/ports/credit.repository';
import {
  DISCOUNT_USE_READER,
  type DiscountUseReader,
} from '../application/ports/discount-use.reader';
import { PrismaDiscountUseReader } from './prisma-discount-use.reader';
import {
  CREDIT_REPORT_READER,
  type CreditReportReader,
} from '../application/ports/credit-report.reader';
import {
  CUSTOMER_GROUP_MEMBERSHIP,
  EXCLUSIVE_CUSTOMERS,
  CUSTOMER_ORDER_HISTORY,
  STORE_FOLLOWS,
  type CustomerGroupMembership,
  type ExclusiveCustomers,
  type CustomerOrderHistory,
  type StoreFollows,
} from '../application/ports/customer-facts';
import { DELIVERED_ORDER_FACTS } from '../application/ports/order-facts';
import { INVITE_POINTS, type InvitePoints } from '../application/ports/invite-points';
import { REFERRAL_SIGNALS, type ReferralSignals } from '../application/ports/referral-signals';
import { WALLET_CREDIT, type WalletCredit } from '../application/ports/wallet-credit';
import { FLASH_SALES, type FlashSales } from '../application/ports/flash-sales';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRepository,
} from '../application/ports/market-setting.repository';
import { OPT_IN_REPOSITORY, type OptInRepository } from '../application/ports/opt-in.repository';
import { COUPON_REPOSITORY, type CouponRepository } from '../application/ports/coupon.repository';
import { CODE_TRY_COUNTERS } from '../application/ports/code-try-limits';
import {
  SAVED_CODE_REPOSITORY,
  type SavedCodeRepository,
} from '../application/ports/saved-code.repository';
import type { CodeTryCounters } from '../contracts/code-tries';
import { CUSTOMER_ACCOUNTS, type CustomerAccounts } from '../application/ports/customer-accounts';
import { INVENTORY_FACADE, type InventoryFacade } from '../../inventory';
import { SETTLED_ADMINS, type SettledAdmins } from '../application/ports/settled-admins';
import { FacadeSettledAdmins } from './facade-settled-admins';
import { PRICE_HISTORY, type PriceHistory } from '../application/ports/price-history';
import {
  PROMOTION_REPOSITORY,
  type PromotionRepository,
} from '../application/ports/promotion.repository';
import { PROMOTIONS_POLICY, type PromotionsPolicy } from '../application/ports/promotions-policy';
import {
  PROMOTION_APPROVAL_REPOSITORY,
  type PromotionApprovalRepository,
} from '../application/ports/promotion-approval.repository';
import {
  REVIEW_QUEUE_REPOSITORY,
  type ReviewQueueRepository,
} from '../application/ports/review-queue.repository';
import { SELLER_ACTIVITY, type SellerActivity } from '../application/ports/seller-activity';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { PRODUCT_NAMES, type ProductNames } from '../application/ports/product-names';
import { PUBLIC_STORES, type PublicStores } from '../application/ports/public-stores';
import {
  FREE_DELIVERY_TARGETS,
  type FreeDeliveryTargets,
} from '../application/ports/free-delivery-targets';
import { FacadeFreeDeliveryTargets } from './facade-free-delivery-targets';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { SELLER_NAMES, type SellerNames } from '../application/ports/seller-names';
import { FacadeGoodsGroups } from './facade-goods-groups';
import { FacadeNameClaimCheck } from './facade-name-claim-check';
import { FacadeProductNames } from './facade-product-names';
import { FacadePublicStores } from './facade-public-stores';
import { FacadeSellerNames } from './facade-seller-names';
import { SELLER_CATALOGUE, type SellerCatalogue } from '../application/ports/seller-catalogue';
import { GOODS_GROUPS, type GoodsGroups } from '../application/ports/goods-groups';
import { NAME_CLAIM_CHECK, type NameClaimCheck } from '../application/ports/name-claim-check';
import {
  GENERAL_COMMISSION,
  type GeneralCommission,
} from '../application/ports/general-commission';
import { SELLER_COMMISSION, type SellerCommission } from '../application/ports/seller-commission';
import {
  FIRST_ORDER_SETTINGS_REPOSITORY,
  SHIPPING_THRESHOLD_REPOSITORY,
  FREE_SHIPPING_MODE_REPOSITORY,
  type FirstOrderSettingsRepository,
  type FreeShippingModeRepository,
  type ShippingThresholdRepository,
} from '../application/ports/settings.repository';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import { ConfigPromotionsPolicy } from './config-promotions-policy';
import {
  promotionLimitOfFile,
  promotionLimitRepository,
  StoredPromotionsPolicy,
} from './stored-promotions-policy';
import { FacadeWalletCredit } from './facade-wallet-credit';
import {
  REWARD_HISTORY_READER,
  type RewardHistoryReader,
} from '../application/ports/reward-history.reader';
import { PrismaRewardHistoryReader } from './prisma-reward-history.reader';
import { PrismaCreditRepository } from './prisma-credit.repository';
import { PrismaCreditReportReader } from './prisma-credit-report.reader';
import { PrismaReferralRepository } from './prisma-referral.repository';
import { FacadeInvitePoints } from './facade-invite-points';
import { BoundReferralSignals } from './bound-referral-signals';
import { BoundDeliveredOrderFacts } from './bound-delivered-order-facts';
import { FacadeSellerCashbackLedger } from './facade-seller-cashback-ledger';
import { FacadePayoutAnchors } from './facade-payout-anchors';
import { PAYOUT_ANCHORS, type PayoutAnchors } from '../application/ports/payout-anchors';
import {
  SELLER_CASHBACK_LEDGER,
  type SellerCashbackLedger,
} from '../application/ports/seller-cashback-ledger';
import { FacadeSellerCatalogue, FacadeSellerCommission } from './facade-seller-campaign-reads';
import { FacadePriceHistory, FacadeSellerActivity } from './facade-seller-price-reads';
import { PrismaMarketSettingRepository } from './prisma-market-setting.repository';
import { PrismaOptInRepository } from './prisma-opt-in.repository';
import { PrismaPromotionRepository } from './prisma-promotion.repository';
import { PrismaPromotionApprovalRepository } from './prisma-promotion-approval.repository';
import { PrismaReviewQueueRepository } from './prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaShippingThresholdRepository,
  PrismaFreeShippingModeRepository,
} from './prisma-settings.repository';
import { CryptoBatchCodeCrypto } from './crypto-batch-code-crypto';
import { FacadeCustomerAccounts } from './facade-customer-accounts';
import { BoundApologyOrders } from './bound-apology-orders';
import { PrismaApologyRepository } from './prisma-apology.repository';
import { PrismaGiftCouponRepository } from './prisma-gift-coupon.repository';
import {
  GIFT_COUPON_REPOSITORY,
  type GiftCouponRepository,
} from '../application/ports/gift-coupon.repository';
import {
  REFERRAL_FIGURES_READER,
  type ReferralFiguresReader,
} from '../application/ports/referral-figures.reader';
import { PrismaReferralFiguresReader } from './prisma-referral-figures.reader';
import { PrismaCouponFiguresReader } from './prisma-coupon-figures.reader';
import { PrismaCouponListReader } from './prisma-coupon-list.reader';
import { PrismaCouponRepository } from './prisma-coupon.repository';
import { PrismaSavedCodeRepository } from './prisma-saved-code.repository';
import { SubjectCodeTryCounters } from './subject-code-try-counters';
import { APOLOGY_ORDERS } from '../application/ports/apology-orders';
import {
  APOLOGY_REPOSITORY,
  type ApologyRepository,
} from '../application/ports/apology.repository';
import {
  COUPON_FIGURES_READER,
  type CouponFiguresReader,
} from '../application/ports/coupon-figures.reader';
import { COUPON_LIST_READER, type CouponListReader } from '../application/ports/coupon-list.reader';
import {
  REFERRAL_LIST_READER,
  type ReferralListReader,
} from '../application/ports/referral-list.reader';
import {
  REFERRAL_POINTS_REPOSITORY,
  type ReferralPointsRepository,
} from '../application/ports/referral-points.repository';
import {
  REFERRAL_TERMS_REPOSITORY,
  type ReferralTermsRepository,
} from '../application/ports/referral-terms.repository';
import { PrismaReferralListReader } from './prisma-referral-list.reader';
import { PrismaReferralPointsRepository } from './prisma-referral-points.repository';
import { PrismaReferralTermsRepository } from './prisma-referral-terms.repository';
import { PrismaBatchCodeRepository } from './prisma-batch-code.repository';
import { RedemptionFlashSales } from './redemption-flash-sales';
import { PrismaRedemptionRepository } from './prisma-redemption.repository';
import {
  REDEMPTION_REPOSITORY,
  type RedemptionRepository,
} from '../application/ports/redemption.repository';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

/** Binds the ports of promotions. Only this layer may reach `PrismaService`. */
export const promotionsProviders: readonly FactoryProvider[] = [
  {
    provide: PROMOTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PromotionRepository =>
      new PrismaPromotionRepository(prisma),
  },
  {
    provide: OPT_IN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OptInRepository => new PrismaOptInRepository(prisma),
  },
  {
    provide: PROMOTION_APPROVAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PromotionApprovalRepository =>
      new PrismaPromotionApprovalRepository(prisma),
  },
  {
    provide: REVIEW_QUEUE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewQueueRepository =>
      new PrismaReviewQueueRepository(prisma),
  },
  {
    provide: MARKET_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketSettingRepository =>
      new PrismaMarketSettingRepository(prisma),
  },
  {
    provide: FIRST_ORDER_SETTINGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FirstOrderSettingsRepository =>
      new PrismaFirstOrderSettingsRepository(prisma),
  },
  {
    provide: SHIPPING_THRESHOLD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShippingThresholdRepository =>
      new PrismaShippingThresholdRepository(prisma),
  },
  {
    provide: FREE_SHIPPING_MODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FreeShippingModeRepository =>
      new PrismaFreeShippingModeRepository(prisma),
  },
  {
    provide: WAS_PRICE_RULES,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): WasPriceRules => new FacadeWasPriceRules(settings),
  },
  {
    provide: PROMOTIONS_POLICY,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE, PrismaService, UNIT_OF_WORK, CLOCK],
    useFactory: (
      markets: MarketRegistry,
      tax: AdviserTopicsFacade,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ): PromotionsPolicy =>
      new StoredPromotionsPolicy(
        new ConfigPromotionsPolicy(markets, tax),
        markets,
        promotionLimitRepository(prisma),
        unitOfWork,
        clock,
      ),
  },
  {
    provide: PROMOTION_LIMIT_ADMIN,
    inject: [
      MarketRegistry,
      PrismaService,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      STEP_UP_CONSUMER,
      AUDIT_WRITER,
      IDENTITY_FACADE,
    ],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      stepUp: StepUpProofConsumer,
      audit: AuditWriter,
      identity: IdentityFacade,
    ): PromotionLimitDependencies => {
      const currency = (market: MarketContext) => markets.get(market.marketId).defaultCurrency;
      return {
        unitOfWork,
        clock,
        ids,
        stepUp,
        repository: promotionLimitRepository(prisma),
        definitions: PROMOTION_LIMITS,
        fileAmount: (market, setting) => promotionLimitOfFile(markets, market, setting),
        currency,
        stepUpActions: PROMOTIONS_LIMIT_STEP_UPS,
        record: (context, decision) =>
          audit.record(context, promotionLimitEntry(decision, currency(context.market))),
        namesOf: limitAdminNames(identity),
        settledAdmins: async (context) => {
          const answer = await identity.settledPlatformAdmins(context);
          return answer.ok ? answer.value : null;
        },
        conflictOf: promotionLimitConflict,
      };
    },
  },
  {
    provide: BATCH_CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BatchCodeRepository =>
      new PrismaBatchCodeRepository(prisma),
  },
  {
    provide: BATCH_CODE_CRYPTO,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): BatchCodeCrypto =>
      new CryptoBatchCodeCrypto(config.promotionsCodePepper),
  },
  {
    provide: COUPON_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CouponRepository => new PrismaCouponRepository(prisma),
  },
  {
    provide: SAVED_CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SavedCodeRepository =>
      new PrismaSavedCodeRepository(prisma),
  },
  {
    provide: CODE_TRY_COUNTERS,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): CodeTryCounters =>
      new SubjectCodeTryCounters(counters),
  },
  {
    provide: COUPON_FIGURES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CouponFiguresReader =>
      new PrismaCouponFiguresReader(prisma),
  },
  {
    provide: REFERRAL_FIGURES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReferralFiguresReader =>
      new PrismaReferralFiguresReader(prisma),
  },
  {
    provide: COUPON_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CouponListReader => new PrismaCouponListReader(prisma),
  },
  {
    provide: APOLOGY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ApologyRepository => new PrismaApologyRepository(prisma),
  },
  {
    provide: GIFT_COUPON_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): GiftCouponRepository =>
      new PrismaGiftCouponRepository(prisma),
  },
  // Bound to ordering's facade by `PromotionsOrderEventsModule` (ordering imports promotions).
  { provide: APOLOGY_ORDERS, useFactory: () => new BoundApologyOrders() },
  {
    provide: CUSTOMER_ACCOUNTS,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): CustomerAccounts =>
      new FacadeCustomerAccounts(identity),
  },
  {
    provide: SETTLED_ADMINS,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): SettledAdmins => new FacadeSettledAdmins(identity),
  },
  {
    provide: REDEMPTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RedemptionRepository =>
      new PrismaRedemptionRepository(prisma),
  },
  {
    provide: FLASH_SALES,
    inject: [UNIT_OF_WORK, REDEMPTION_REPOSITORY],
    useFactory: (units: UnitOfWork, redemptions: RedemptionRepository): FlashSales =>
      new RedemptionFlashSales(units, redemptions),
  },
  {
    provide: SELLER_ACTIVITY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerActivity => new FacadeSellerActivity(sellers),
  },
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
  {
    provide: PUBLIC_STORES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): PublicStores => new FacadePublicStores(sellers),
  },
  {
    provide: FREE_DELIVERY_TARGETS,
    inject: [SERVICE_AREA_READER, SELLERS_FACADE],
    useFactory: (areas: ServiceAreaReader, sellers: SellersFacade): FreeDeliveryTargets =>
      new FacadeFreeDeliveryTargets(areas, sellers),
  },
  {
    provide: SELLER_NAMES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerNames => new FacadeSellerNames(sellers),
  },
  {
    provide: PRODUCT_NAMES,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): ProductNames => new FacadeProductNames(catalog),
  },
  {
    provide: PRICE_HISTORY,
    inject: [PRICING_FACADE, CATALOG_FACADE, INVENTORY_FACADE, SELLERS_FACADE],
    useFactory: (
      pricing: PricingFacade,
      catalog: CatalogFacade,
      inventory: InventoryFacade,
      sellers: SellersFacade,
    ): PriceHistory => new FacadePriceHistory(pricing, catalog, inventory, sellers),
  },
  {
    provide: SELLER_COMMISSION,
    inject: [COMMISSION_PAYOUTS_FACADE, CATALOG_FACADE, TAX_FACADE],
    useFactory: (
      payouts: CommissionPayoutsFacade,
      catalog: CatalogFacade,
      tax: TaxFacade,
    ): SellerCommission => new FacadeSellerCommission(payouts, catalog, tax),
  },
  {
    provide: GENERAL_COMMISSION,
    inject: [COMMISSION_PAYOUTS_GENERAL_RATE_FACADE],
    useFactory: (commission: CommissionPayoutsGeneralRateFacade): GeneralCommission => ({
      rateBps: async (context) => {
        const read = await commission.generalRateBps(context);
        return read.ok ? read.value : null;
      },
    }),
  },
  {
    provide: SELLER_CATALOGUE,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): SellerCatalogue => new FacadeSellerCatalogue(catalog),
  },
  {
    provide: GOODS_GROUPS,
    inject: [CATALOG_FACADE, STOREFRONT_FACADE],
    useFactory: (catalog: CatalogFacade, storefront: StorefrontFacade): GoodsGroups =>
      new FacadeGoodsGroups(catalog, storefront),
  },
  {
    provide: NAME_CLAIM_CHECK,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): NameClaimCheck =>
      new FacadeNameClaimCheck(certification),
  },
  // Phase 3. The last-order read is `customers`' facade (customers phase 1); the reads no module
  // publishes yet are fail-closed adapters; store follows are `engagement`'s facade (phase 3) (see their file).
  {
    provide: CUSTOMER_ORDER_HISTORY,
    inject: [CUSTOMERS_READ_FACADE],
    useFactory: (customers: CustomersReadFacade): CustomerOrderHistory =>
      new FacadeCustomerOrderHistory(customers),
  },
  {
    provide: CUSTOMER_GROUP_MEMBERSHIP,
    inject: [CUSTOMERS_READ_FACADE],
    useFactory: (customers: CustomersReadFacade): CustomerGroupMembership =>
      new FacadeCustomerGroupMembership(customers),
  },
  {
    provide: EXCLUSIVE_CUSTOMERS,
    inject: [CUSTOMERS_READ_FACADE, CUSTOMERS_CHECKOUT_FACADE],
    useFactory: (
      customers: CustomersReadFacade,
      checkout: CustomersCheckoutFacade,
    ): ExclusiveCustomers => new FacadeExclusiveCustomers(customers, checkout),
  },
  {
    provide: STORE_FOLLOWS,
    inject: [ENGAGEMENT_FACADE],
    useFactory: (engagement: EngagementFacade): StoreFollows => new FacadeStoreFollows(engagement),
  },
  // Bound to ordering's facade by `PromotionsOrderEventsModule` (ordering imports promotions).
  { provide: DELIVERED_ORDER_FACTS, useFactory: () => new BoundDeliveredOrderFacts() },
  {
    provide: INVITE_POINTS,
    inject: [LOYALTY_INVITES_FACADE],
    useFactory: (loyalty: LoyaltyInvitesFacade): InvitePoints => new FacadeInvitePoints(loyalty),
  },
  { provide: REFERRAL_SIGNALS, useFactory: (): ReferralSignals => new BoundReferralSignals() },
  {
    provide: SELLER_CASHBACK_LEDGER,
    inject: [COMMISSION_PAYOUTS_FACADE],
    useFactory: (commission: CommissionPayoutsFacade): SellerCashbackLedger =>
      new FacadeSellerCashbackLedger(commission),
  },
  {
    provide: PAYOUT_ANCHORS,
    inject: [COMMISSION_PAYOUTS_FACADE],
    useFactory: (commission: CommissionPayoutsFacade): PayoutAnchors =>
      new FacadePayoutAnchors(commission),
  },
  {
    provide: WALLET_CREDIT,
    inject: [WALLET_FACADE, WALLET_SETTLEMENT_FACADE],
    useFactory: (wallet: WalletFacade, settlements: WalletSettlementFacade): WalletCredit =>
      new FacadeWalletCredit(wallet, settlements),
  },
  {
    provide: CREDIT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CreditRepository => new PrismaCreditRepository(prisma),
  },
  {
    provide: REWARD_HISTORY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RewardHistoryReader =>
      new PrismaRewardHistoryReader(prisma),
  },
  {
    provide: DISCOUNT_USE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DiscountUseReader => new PrismaDiscountUseReader(prisma),
  },
  {
    provide: CREDIT_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CreditReportReader => new PrismaCreditReportReader(prisma),
  },
  {
    provide: REFERRAL_TERMS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReferralTermsRepository =>
      new PrismaReferralTermsRepository(prisma),
  },
  {
    provide: REFERRAL_POINTS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReferralPointsRepository =>
      new PrismaReferralPointsRepository(prisma),
  },
  {
    provide: REFERRAL_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReferralListReader => new PrismaReferralListReader(prisma),
  },
  {
    provide: REFERRAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReferralRepository => new PrismaReferralRepository(prisma),
  },
];
