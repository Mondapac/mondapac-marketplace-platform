import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  COMMISSION_PAYOUTS_WORK_QUEUE_COUNT_READER,
  type CommissionPayoutsWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import {
  MONEY_TO_SELLERS_READER,
  type MoneyToSellersReader,
} from '../application/ports/money-to-sellers.reader';
import { PrismaMoneyToSellersReader } from './prisma-money-to-sellers.reader';
import {
  OWED_TO_SELLERS_READER,
  type OwedToSellersReader,
} from '../application/ports/owed-to-sellers.reader';
import { PrismaOwedToSellersReader } from './prisma-owed-to-sellers.reader';
import { PrismaCommissionPayoutsWorkQueueCountReader } from './prisma-work-queue-count.reader';
import {
  LEDGER_REPORT_READER,
  type LedgerReportReader,
} from '../application/ports/ledger-report.reader';
import {
  RELEASED_SALES_READER,
  type ReleasedSalesReader,
} from '../application/ports/released-sales.reader';
import { PrismaReleasedSalesReader } from './prisma-released-sales.reader';
import { PrismaLedgerReportReader } from './prisma-ledger-report.reader';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  COMMISSION_DOCUMENT_CIPHER,
  COMMISSION_DOCUMENT_GATE,
  COMMISSION_DOCUMENT_PEOPLE,
  COMMISSION_DOCUMENT_TASKS,
  COMMISSION_DOCUMENTS,
  COMMISSION_POSTINGS,
  COMMISSION_RETURNED_RULE,
  type CommissionDocumentCipher,
  type CommissionDocumentGate,
  type CommissionDocumentPeople,
  type CommissionDocumentRepository,
  type CommissionPostingReader,
  type CommissionReturnedRule,
  SELLER_IDENTITY_ACCESS,
  type SellerIdentityAccess,
} from '../application/ports/commission-documents';
import {
  FacadeCommissionDocumentPeople,
  FacadeSellerIdentityAccess,
  SettingsCommissionReturnedRule,
} from './facade-commission-document-facts';
import { PrismaCommissionDocumentRepository } from './prisma-commission-document.repository';
import { PrismaCommissionPostingReader } from './prisma-commission-posting.reader';
import { SubjectKeyCommissionDocumentCipher } from './subject-key-commission-document-cipher';
import { TopicsCommissionDocumentGate } from './topics-commission-document-gate';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  MARKET_COMMISSION_READER,
  MarketCommissionReader,
} from '../application/market-commission-reader';
import {
  COMMISSION_PREVIEW_READER,
  MARKET_COMMISSION_REPOSITORY,
  type CommissionPreviewReader,
  type MarketCommissionRepository,
} from '../application/ports/market-commission.repository';
import { SAFETY_LIMITS, type SafetyLimitsReader } from '../application/ports/safety-limits';
import { ConfigSafetyLimits } from './config-safety-limits';
import { PrismaCommissionPreviewReader } from './prisma-commission-preview.reader';
import {
  COMMISSION_POLICY,
  type CommissionPolicy,
  type CommissionRewardTax,
} from '../application/ports/commission-policy';
import {
  MONEY_CHECK_REPOSITORY,
  type MoneyCheckRepository,
} from '../application/ports/money-check.repository';
import { MONEY_BOOKS_READER, type MoneyBooksReader } from '../application/ports/money-books';
import { PrismaMoneyBooksReader } from './prisma-money-books.reader';
import { PrismaMoneyCheckRepository } from './prisma-money-check.repository';
import { LEDGER_REPOSITORY, type LedgerRepository } from '../application/ports/ledger.repository';
import {
  COMMISSION_REWARD_REPOSITORY,
  type CommissionRewardRepository,
} from '../application/ports/commission-reward.repository';
import { PrismaCommissionRewardRepository } from './prisma-commission-reward.repository';
import { SELLER_DIRECTORY, type SellerDirectory } from '../application/ports/seller-directory';
import {
  ELIGIBILITY_ANCHOR_REPOSITORY,
  type EligibilityAnchorRepository,
} from '../application/ports/eligibility-anchor.repository';
import {
  PAYOUT_HOLD_REPOSITORY,
  type PayoutHoldRepository,
} from '../application/ports/payout-hold.repository';
import {
  PAYOUT_TERMS_POLICY,
  type PayoutTermsPolicy,
} from '../application/ports/payout-terms-policy';
import {
  SELLER_SETTING_REPOSITORY,
  type SellerSettingRepository,
} from '../application/ports/seller-setting.repository';
import { PAYOUT_TERMS_RESOLVER, PayoutTermsResolver } from '../application/payout-terms-resolver';
import {
  DISPUTE_REPOSITORY,
  type DisputeRepository,
} from '../application/ports/dispute.repository';
import {
  ADMIN_MONEY_CHECK_READER,
  type AdminMoneyCheckReader,
} from '../application/ports/admin-money-check.reader';
import { PrismaAdminMoneyCheckReader } from './prisma-admin-money-check.reader';
import { ADMIN_NAMES, type AdminNames } from '../application/ports/admin-names';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { IdentityAdminNames } from './identity-admin-names';
import { SELLER_NAMES, type SellerNames } from '../application/ports/seller-names';
import {
  PAYOUT_CURSOR_REPOSITORY,
  type PayoutCursorRepository,
} from '../application/ports/payout-cursor.repository';
import { PROVIDER_MODE } from '../application/ports/provider-mode';
import type { ProviderMode } from '../domain/provider-mode';
import {
  PAYOUT_FUNDING_REPOSITORY,
  type PayoutFundingRepository,
} from '../application/ports/payout-funding.repository';
import {
  PAYOUT_POLICY,
  PAYOUT_PREREQUISITES,
  SELLER_PAYOUT_ACCESS,
  type PayoutPolicy,
  type PayoutPrerequisites,
  type SellerPayoutAccess,
} from '../application/ports/payout-gateways';
import { PAYOUT_REPOSITORY, type PayoutRepository } from '../application/ports/payout.repository';
import {
  ADMIN_PAYOUT_LIST_READER,
  type AdminPayoutListReader,
} from '../application/ports/admin-payout-list.reader';
import { HELD_MONEY_READER, type HeldMoneyReader } from '../application/ports/held-money.reader';
import { PrismaHeldMoneyReader } from './prisma-held-money.reader';
import { STORE_NAME_SEARCH, type StoreNameSearch } from '../application/ports/store-name-search';
import {
  ADMIN_DISPUTE_LIST_READER,
  type AdminDisputeListReader,
} from '../application/ports/admin-dispute-list.reader';
import { PrismaAdminDisputeListReader } from './prisma-admin-dispute-list.reader';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { PrismaAdminPayoutListReader } from './prisma-admin-payout-list.reader';
import {
  SELLER_PAGE_LIST_READER,
  type SellerPageListReader,
} from '../application/ports/seller-page-list.reader';
import { PrismaSellerPageListReader } from './prisma-seller-page-list.reader';
import {
  MARKET_LEDGER_READER,
  type MarketLedgerReader,
} from '../application/ports/market-ledger.reader';
import { PrismaMarketLedgerReader } from './prisma-market-ledger.reader';
import {
  PAYOUT_ORDER_READER,
  type PayoutOrderReader,
} from '../application/ports/payout-order.reader';
import { PrismaPayoutOrderReader } from './prisma-payout-order.reader';
import { ConfigPayoutPolicy } from './config-payout-policy';
import { PrismaPayoutFundingRepository } from './prisma-payout-funding.repository';
import { PrismaPayoutCursorRepository } from './prisma-payout-cursor.repository';
import { PrismaPayoutRepository } from './prisma-payout.repository';
import { SellersSellerPayoutAccess } from './sellers-seller-payout-access';
import { CONNECTIONS, type Connections } from '../../../platform/connections/connections';
import { stripeKeysFrom } from '../../../platform/stripe/stripe-keys';
import { IdentitySellersPayoutPrerequisites } from './identity-sellers-payout-prerequisites';
import { isLiveStripeKey } from './live-stripe-key';
import {
  SELLER_OWNER_SECOND_FACTOR,
  type SellerOwnerSecondFactorReader,
} from '../../identity/contracts/seller-owner-second-factor.contract';
import {
  SELLER_BUSINESS_RECHECK,
  type SellerBusinessRecheckReader,
} from '../../sellers/contracts/seller-business-recheck.contract';
import { PrismaDisputeRepository } from './prisma-dispute.repository';
import { PrismaDisputeCaseWorkRepository } from './prisma-dispute-case-work.repository';
import {
  DISPUTE_CASE_WORK_REPOSITORY,
  type DisputeCaseWorkRepository,
} from '../application/ports/dispute-case-work.repository';
import { SellersSellerNames } from './sellers-seller-names';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import {
  OWN_TAX_STATUS_FACADE,
  type OwnTaxStatusFacade,
} from '../../tax/contracts/own-tax-status.contract';
import {
  COMMISSION_TAX_FACADE,
  type CommissionTaxFacade,
} from '../../tax/contracts/commission-tax.contract';
import { COMMISSION_TAX_RULES, type CommissionTaxRules } from '../application/ports/commission-tax';
import { FacadeCommissionTax } from './facade-commission-tax';
import { OwnTaxStatusPrerequisite } from './own-tax-status-prerequisite';
import { ConfigCommissionPolicy } from './config-commission-policy';
import { ConfigPayoutTermsPolicy } from './config-payout-terms-policy';
import { PrismaEligibilityAnchorRepository } from './prisma-eligibility-anchor.repository';
import { PrismaPayoutHoldRepository } from './prisma-payout-hold.repository';
import { CATALOG_COMMISSION_FACADE, type CatalogCommissionFacade } from '../../catalog';
import {
  CATEGORY_DIFFERENCE_REPOSITORY,
  type CategoryDifferenceRepository,
} from '../application/ports/category-difference.repository';
import {
  COMMISSION_CATEGORIES,
  type CommissionCategories,
} from '../application/ports/commission-categories';
import {
  OFFER_CATEGORY_REPOSITORY,
  type OfferCategoryRepository,
} from '../application/ports/offer-category.repository';
import { PrismaOfferCategoryRepository } from './prisma-offer-category.repository';
import { FacadeCommissionCategories } from './facade-commission-categories';
import { PrismaCategoryDifferenceRepository } from './prisma-category-difference.repository';
import { PrismaSellerSettingRepository } from './prisma-seller-setting.repository';
import { PrismaMarketCommissionRepository } from './prisma-market-commission.repository';
import { PrismaLedgerRepository } from './prisma-ledger.repository';
import { SellersSellerDirectory } from './sellers-seller-directory';

/** Binds the ports of commission-payouts. Only this layer may reach `PrismaService`. */
export const commissionPayoutsProviders: readonly FactoryProvider[] = [
  {
    provide: COMMISSION_DOCUMENTS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionDocumentRepository =>
      new PrismaCommissionDocumentRepository(prisma),
  },
  {
    // What a payout and a refund owe is written to the same tables.
    provide: COMMISSION_DOCUMENT_TASKS,
    inject: [COMMISSION_DOCUMENTS],
    useFactory: (documents: CommissionDocumentRepository) => documents,
  },
  {
    provide: COMMISSION_POSTINGS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionPostingReader =>
      new PrismaCommissionPostingReader(prisma),
  },
  {
    provide: COMMISSION_DOCUMENT_GATE,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE],
    useFactory: (markets: MarketRegistry, tax: AdviserTopicsFacade): CommissionDocumentGate =>
      new TopicsCommissionDocumentGate(markets, tax),
  },
  {
    provide: COMMISSION_RETURNED_RULE,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): CommissionReturnedRule =>
      new SettingsCommissionReturnedRule(settings),
  },
  {
    provide: COMMISSION_DOCUMENT_PEOPLE,
    inject: [SETTINGS_FACADE, SELLERS_FACADE],
    useFactory: (settings: SettingsFacade, sellers: SellersFacade): CommissionDocumentPeople =>
      new FacadeCommissionDocumentPeople(settings, sellers),
  },
  {
    provide: SELLER_IDENTITY_ACCESS,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerIdentityAccess =>
      new FacadeSellerIdentityAccess(sellers),
  },
  {
    provide: COMMISSION_DOCUMENT_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): CommissionDocumentCipher =>
      new SubjectKeyCommissionDocumentCipher(keys),
  },
  {
    provide: RELEASED_SALES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReleasedSalesReader =>
      new PrismaReleasedSalesReader(prisma),
  },
  {
    provide: LEDGER_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LedgerReportReader => new PrismaLedgerReportReader(prisma),
  },
  {
    provide: COMMISSION_PAYOUTS_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionPayoutsWorkQueueCountReader =>
      new PrismaCommissionPayoutsWorkQueueCountReader(prisma),
  },
  {
    provide: OWED_TO_SELLERS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OwedToSellersReader =>
      new PrismaOwedToSellersReader(prisma),
  },
  {
    provide: MONEY_TO_SELLERS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MoneyToSellersReader =>
      new PrismaMoneyToSellersReader(prisma),
  },
  {
    provide: LEDGER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LedgerRepository => new PrismaLedgerRepository(prisma),
  },
  {
    provide: COMMISSION_REWARD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionRewardRepository =>
      new PrismaCommissionRewardRepository(prisma),
  },
  {
    provide: COMMISSION_POLICY,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE],
    useFactory: (
      markets: MarketRegistry,
      tax: AdviserTopicsFacade,
    ): CommissionPolicy & CommissionRewardTax => new ConfigCommissionPolicy(markets, tax),
  },
  {
    provide: MARKET_COMMISSION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketCommissionRepository =>
      new PrismaMarketCommissionRepository(prisma),
  },
  {
    provide: COMMISSION_PREVIEW_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CommissionPreviewReader =>
      new PrismaCommissionPreviewReader(prisma),
  },
  {
    provide: SAFETY_LIMITS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): SafetyLimitsReader => new ConfigSafetyLimits(markets),
  },
  {
    provide: CATEGORY_DIFFERENCE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CategoryDifferenceRepository =>
      new PrismaCategoryDifferenceRepository(prisma),
  },
  {
    provide: OFFER_CATEGORY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferCategoryRepository =>
      new PrismaOfferCategoryRepository(prisma),
  },
  {
    provide: COMMISSION_CATEGORIES,
    inject: [CATALOG_COMMISSION_FACADE],
    useFactory: (catalog: CatalogCommissionFacade): CommissionCategories =>
      new FacadeCommissionCategories(catalog),
  },
  {
    provide: MARKET_COMMISSION_READER,
    inject: [COMMISSION_POLICY, MARKET_COMMISSION_REPOSITORY],
    useFactory: (policy: CommissionPolicy, stored: MarketCommissionRepository) =>
      new MarketCommissionReader(policy, stored),
  },
  {
    provide: SELLER_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerSettingRepository =>
      new PrismaSellerSettingRepository(prisma),
  },
  {
    provide: ELIGIBILITY_ANCHOR_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): EligibilityAnchorRepository =>
      new PrismaEligibilityAnchorRepository(prisma),
  },
  {
    provide: PAYOUT_HOLD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutHoldRepository =>
      new PrismaPayoutHoldRepository(prisma),
  },
  {
    provide: PAYOUT_TERMS_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PayoutTermsPolicy =>
      new ConfigPayoutTermsPolicy(markets),
  },
  {
    provide: PAYOUT_TERMS_RESOLVER,
    inject: [PAYOUT_TERMS_POLICY, MARKET_COMMISSION_REPOSITORY, SELLER_SETTING_REPOSITORY],
    useFactory: (
      policy: PayoutTermsPolicy,
      market: MarketCommissionRepository,
      sellers: SellerSettingRepository,
    ) => new PayoutTermsResolver(policy, market, sellers),
  },
  {
    provide: DISPUTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DisputeRepository => new PrismaDisputeRepository(prisma),
  },
  {
    provide: DISPUTE_CASE_WORK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DisputeCaseWorkRepository =>
      new PrismaDisputeCaseWorkRepository(prisma),
  },
  {
    provide: SELLER_NAMES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerNames => new SellersSellerNames(sellers),
  },
  {
    provide: ADMIN_NAMES,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): AdminNames => new IdentityAdminNames(identity),
  },
  {
    provide: SELLER_DIRECTORY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDirectory => new SellersSellerDirectory(sellers),
  },
  {
    provide: ADMIN_PAYOUT_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminPayoutListReader =>
      new PrismaAdminPayoutListReader(prisma),
  },
  {
    provide: HELD_MONEY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): HeldMoneyReader => new PrismaHeldMoneyReader(prisma),
  },
  {
    provide: ADMIN_DISPUTE_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminDisputeListReader =>
      new PrismaAdminDisputeListReader(prisma),
  },
  {
    provide: ADMIN_MONEY_CHECK_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminMoneyCheckReader =>
      new PrismaAdminMoneyCheckReader(prisma),
  },
  {
    provide: SELLER_PAGE_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerPageListReader =>
      new PrismaSellerPageListReader(prisma),
  },
  {
    provide: MARKET_LEDGER_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketLedgerReader => new PrismaMarketLedgerReader(prisma),
  },
  {
    provide: PAYOUT_ORDER_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutOrderReader => new PrismaPayoutOrderReader(prisma),
  },
  {
    provide: STORE_NAME_SEARCH,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreNameSearch => new SellersSellerNames(sellers),
  },
  {
    // The super list export (CSV and XLSX): every cell a string value, never a formula.
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: PAYOUT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutRepository => new PrismaPayoutRepository(prisma),
  },
  {
    provide: MONEY_CHECK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MoneyCheckRepository =>
      new PrismaMoneyCheckRepository(prisma),
  },
  {
    provide: MONEY_BOOKS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MoneyBooksReader => new PrismaMoneyBooksReader(prisma),
  },
  {
    provide: PAYOUT_CURSOR_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutCursorRepository =>
      new PrismaPayoutCursorRepository(prisma),
  },
  {
    provide: PAYOUT_FUNDING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PayoutFundingRepository =>
      new PrismaPayoutFundingRepository(prisma),
  },
  {
    provide: PAYOUT_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PayoutPolicy => new ConfigPayoutPolicy(markets),
  },
  {
    provide: SELLER_PAYOUT_ACCESS,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerPayoutAccess =>
      new SellersSellerPayoutAccess(sellers),
  },
  {
    provide: COMMISSION_TAX_RULES,
    inject: [COMMISSION_TAX_FACADE],
    useFactory: (tax: CommissionTaxFacade): CommissionTaxRules => new FacadeCommissionTax(tax),
  },
  {
    provide: PAYOUT_PREREQUISITES,
    inject: [
      SELLER_OWNER_SECOND_FACTOR,
      SELLER_BUSINESS_RECHECK,
      CONNECTIONS,
      OWN_TAX_STATUS_FACADE,
    ],
    // Mondapac's own tax status, then the owner's second factor, then the business number: all three.
    useFactory: (
      owners: SellerOwnerSecondFactorReader,
      businesses: SellerBusinessRecheckReader,
      connections: Connections,
      tax: OwnTaxStatusFacade,
    ): PayoutPrerequisites => {
      const { secretKey } = stripeKeysFrom(connections);
      const live = () => isLiveStripeKey(secretKey());
      const seller = new IdentitySellersPayoutPrerequisites(owners, businesses, live);
      return new OwnTaxStatusPrerequisite(live, tax, seller);
    },
  },
  {
    provide: PROVIDER_MODE,
    inject: [CONNECTIONS],
    useFactory: (connections: Connections): (() => ProviderMode) => {
      const { secretKey } = stripeKeysFrom(connections);
      return () => (isLiveStripeKey(secretKey()) ? 'live' : 'test');
    },
  },
];
