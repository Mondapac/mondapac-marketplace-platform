import type { FactoryProvider } from '@nestjs/common';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  CUSTOMER_GROUP_AUDIENCE_FACADE,
  CUSTOMERS_CHECKOUT_FACADE,
  CUSTOMERS_INVITED_FACADE,
  type CustomerGroupAudienceFacade,
  type CustomersCheckoutFacade,
  type CustomersInvitedFacade,
} from '../../customers';
import { LANGUAGES_FACADE, type LanguagesFacade } from '../../languages';
import { LEGAL_FACADE, type LegalFacade } from '../../legal';
import {
  PROMOTIONS_CAMPAIGN_FACADE,
  PROMOTIONS_REFERRAL_FACADE,
  type PromotionsCampaignFacade,
  type PromotionsReferralFacade,
} from '../../promotions';
import {
  COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
  COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
  type CommissionPayoutsGeneralRateFacade,
  COMMISSION_PAYOUTS_REWARDS_FACADE,
  type CommissionPayoutsReleasedSalesFacade,
  type CommissionPayoutsRewardsFacade,
} from '../../commission-payouts';
import {
  SELLERS_BUSINESS_MATCH_FACADE,
  SELLERS_FACADE,
  type SellersBusinessMatchFacade,
  type SellersFacade,
} from '../../sellers';
import { STOREFRONT_CAMPAIGN_FACADE, type StorefrontCampaignFacade } from '../../storefront';
import { CAMPAIGN_CONTENT, type CampaignContent } from '../application/ports/campaign-content';
import { CAMPAIGN_OFFERS, type CampaignOffers } from '../application/ports/campaign-offers';
import {
  CAMPAIGN_EMAIL_REPOSITORY,
  type CampaignEmailRepository,
} from '../application/ports/campaign-email.repository';
import {
  CAMPAIGN_LINK_REPOSITORY,
  type CampaignLinkRepository,
} from '../application/ports/campaign-link.repository';
import {
  CAMPAIGN_REPOSITORY,
  type CampaignRepository,
} from '../application/ports/campaign.repository';
import { DELIVERY_ZONES, type DeliveryZones } from '../application/ports/delivery-zones';
import { CAMPAIGN_PUSH_REGISTRY, type CampaignPushRegistry } from '../contracts/campaign-push';
import { EMAIL_AUDIENCE, type EmailAudience } from '../application/ports/email-audience';
import { EMAIL_SAMPLE_LIMIT, type EmailSampleLimit } from '../application/ports/email-sample-limit';
import {
  MARKETING_POLICY,
  type MarketingPolicy,
  type ReferralRewardTax,
} from '../application/ports/marketing-policy';
import {
  OCCASION_DATES_REPOSITORY,
  type OccasionDatesRepository,
} from '../application/ports/occasion-dates.repository';
import {
  OCCASION_REPOSITORY,
  type OccasionRepository,
} from '../application/ports/occasion.repository';
import { EARLIER_SOURCES, type EarlierSources } from '../application/ports/earlier-sources';
import { SOURCE_REPOSITORY, type SourceRepository } from '../application/ports/source.repository';
import {
  REFERRAL_BANK_ACCOUNTS,
  REFERRAL_SALES,
  REFERRAL_SHOPS,
  type ReferralBankAccounts,
  type ReferralSales,
  type ReferralShops,
} from '../application/ports/referral-facts';
import {
  GENERAL_COMMISSION,
  type GeneralCommission,
} from '../application/ports/general-commission';
import { REFERRAL_REWARDS, type ReferralRewards } from '../application/ports/referral-rewards';
import {
  REFERRAL_CODES,
  SELLER_REFERRAL_REPOSITORY,
  type ReferralCodes,
  type SellerReferralRepository,
} from '../application/ports/seller-referral.repository';
import { OFFER_SPEND, type OfferSpend } from '../application/ports/offer-spend';
import { TEXT_LANGUAGES, type TextLanguages } from '../application/ports/text-languages';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import { ConfigMarketingPolicy } from './config-marketing-policy';
import { FacadeEmailAudience } from './facade-email-audience';
import { PrismaCampaignEmailRepository } from './prisma-campaign-email.repository';
import { SubjectEmailSampleLimit } from './subject-email-sample-limit';
import { PrismaCampaignLinkRepository } from './prisma-campaign-link.repository';
import {
  FacadeReferralSales,
  FacadeReferralShops,
  LateBoundReferralBankAccounts,
} from './facade-referral-facts';
import { FacadeReferralRewards } from './facade-referral-rewards';
import { PrismaSellerReferralRepository } from './prisma-seller-referral.repository';
import { RandomReferralCodes } from './random-referral-codes';
import { FacadeEarlierSources } from './facade-earlier-sources';
import { PrismaCampaignRepository } from './prisma-campaign.repository';
import { PrismaOccasionRepository } from './prisma-occasion.repository';
import { PrismaOccasionDatesRepository } from './prisma-occasion-dates.repository';
import { PrismaSourceRepository } from './prisma-source.repository';
import { PromotionsCampaignOffers } from './promotions-campaign-offers';
import {
  CAMPAIGNS_AHEAD_READER,
  type CampaignsAheadReader,
} from '../application/ports/campaigns-ahead.reader';
import { PrismaCampaignsAheadReader } from './prisma-campaigns-ahead.reader';
import { PAYMENT_FEES, type PaymentFees } from '../application/ports/payment-fees';
import { PromotionsPaymentFees } from './promotions-payment-fees';
import { PromotionsOfferSpend } from './promotions-offer-spend';
import { ServiceAreaDeliveryZones } from './service-area-delivery-zones';
import { StorefrontCampaignContent } from './storefront-campaign-content';

/** Binds the ports of marketing. Only this layer may reach `PrismaService` and other modules. */
export const marketingProviders: readonly FactoryProvider[] = [
  {
    provide: OCCASION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OccasionRepository => new PrismaOccasionRepository(prisma),
  },
  {
    provide: CAMPAIGNS_AHEAD_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CampaignsAheadReader =>
      new PrismaCampaignsAheadReader(prisma),
  },
  {
    provide: CAMPAIGN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CampaignRepository => new PrismaCampaignRepository(prisma),
  },
  {
    provide: CAMPAIGN_LINK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CampaignLinkRepository =>
      new PrismaCampaignLinkRepository(prisma),
  },
  {
    provide: CAMPAIGN_EMAIL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CampaignEmailRepository =>
      new PrismaCampaignEmailRepository(prisma),
  },
  {
    provide: EMAIL_AUDIENCE,
    inject: [LEGAL_FACADE, CUSTOMER_GROUP_AUDIENCE_FACADE, CAMPAIGN_PUSH_REGISTRY],
    useFactory: (
      legal: LegalFacade,
      groups: CustomerGroupAudienceFacade,
      push: CampaignPushRegistry,
    ): EmailAudience => new FacadeEmailAudience(legal, groups, push),
  },
  {
    provide: TEXT_LANGUAGES,
    inject: [LANGUAGES_FACADE],
    useFactory: (languages: LanguagesFacade): TextLanguages => ({
      writable: (context) => languages.writableLanguages(context),
    }),
  },
  {
    provide: EMAIL_SAMPLE_LIMIT,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): EmailSampleLimit =>
      new SubjectEmailSampleLimit(counters),
  },
  {
    provide: OCCASION_DATES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OccasionDatesRepository =>
      new PrismaOccasionDatesRepository(prisma),
  },
  {
    provide: CAMPAIGN_OFFERS,
    inject: [PROMOTIONS_CAMPAIGN_FACADE],
    useFactory: (promotions: PromotionsCampaignFacade): CampaignOffers =>
      new PromotionsCampaignOffers(promotions),
  },
  {
    provide: PAYMENT_FEES,
    inject: [PROMOTIONS_CAMPAIGN_FACADE],
    useFactory: (promotions: PromotionsCampaignFacade): PaymentFees =>
      new PromotionsPaymentFees(promotions),
  },
  {
    provide: OFFER_SPEND,
    inject: [PROMOTIONS_CAMPAIGN_FACADE],
    useFactory: (promotions: PromotionsCampaignFacade): OfferSpend =>
      new PromotionsOfferSpend(promotions),
  },
  {
    provide: CAMPAIGN_CONTENT,
    inject: [STOREFRONT_CAMPAIGN_FACADE],
    useFactory: (storefront: StorefrontCampaignFacade): CampaignContent =>
      new StorefrontCampaignContent(storefront),
  },
  {
    provide: DELIVERY_ZONES,
    inject: [SERVICE_AREA_READER],
    useFactory: (areas: ServiceAreaReader): DeliveryZones => new ServiceAreaDeliveryZones(areas),
  },
  {
    provide: MARKETING_POLICY,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE],
    useFactory: (
      markets: MarketRegistry,
      tax: AdviserTopicsFacade,
    ): MarketingPolicy & ReferralRewardTax => new ConfigMarketingPolicy(markets, tax),
  },
  {
    provide: SOURCE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SourceRepository => new PrismaSourceRepository(prisma),
  },
  {
    provide: EARLIER_SOURCES,
    inject: [CUSTOMERS_CHECKOUT_FACADE, CUSTOMERS_INVITED_FACADE, PROMOTIONS_REFERRAL_FACADE],
    useFactory: (
      checkout: CustomersCheckoutFacade,
      invited: CustomersInvitedFacade,
      referrals: PromotionsReferralFacade,
    ): EarlierSources => new FacadeEarlierSources(checkout, invited, referrals),
  },
  {
    provide: SELLER_REFERRAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerReferralRepository =>
      new PrismaSellerReferralRepository(prisma),
  },
  { provide: REFERRAL_CODES, useFactory: (): ReferralCodes => new RandomReferralCodes() },
  {
    provide: REFERRAL_SHOPS,
    inject: [SELLERS_FACADE, SELLERS_BUSINESS_MATCH_FACADE],
    useFactory: (sellers: SellersFacade, businesses: SellersBusinessMatchFacade): ReferralShops =>
      new FacadeReferralShops(sellers, businesses),
  },
  {
    provide: REFERRAL_SALES,
    inject: [COMMISSION_PAYOUTS_RELEASED_SALES_FACADE],
    useFactory: (ledger: CommissionPayoutsReleasedSalesFacade): ReferralSales =>
      new FacadeReferralSales(ledger),
  },
  {
    provide: REFERRAL_BANK_ACCOUNTS,
    useFactory: (): ReferralBankAccounts => new LateBoundReferralBankAccounts(),
  },
  {
    provide: REFERRAL_REWARDS,
    inject: [COMMISSION_PAYOUTS_REWARDS_FACADE],
    useFactory: (rewards: CommissionPayoutsRewardsFacade): ReferralRewards =>
      new FacadeReferralRewards(rewards),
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
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
];
