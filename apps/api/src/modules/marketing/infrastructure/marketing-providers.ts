import type { FactoryProvider } from '@nestjs/common';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  CUSTOMERS_CHECKOUT_FACADE,
  CUSTOMERS_INVITED_FACADE,
  type CustomersCheckoutFacade,
  type CustomersInvitedFacade,
} from '../../customers';
import {
  PROMOTIONS_CAMPAIGN_FACADE,
  PROMOTIONS_REFERRAL_FACADE,
  type PromotionsCampaignFacade,
  type PromotionsReferralFacade,
} from '../../promotions';
import {
  COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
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
  CAMPAIGN_LINK_REPOSITORY,
  type CampaignLinkRepository,
} from '../application/ports/campaign-link.repository';
import {
  CAMPAIGN_REPOSITORY,
  type CampaignRepository,
} from '../application/ports/campaign.repository';
import { DELIVERY_ZONES, type DeliveryZones } from '../application/ports/delivery-zones';
import { MARKETING_POLICY, type MarketingPolicy } from '../application/ports/marketing-policy';
import {
  OCCASION_DATES_REPOSITORY,
  type OccasionDatesRepository,
} from '../application/ports/occasion-dates.repository';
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
import { REFERRAL_REWARDS, type ReferralRewards } from '../application/ports/referral-rewards';
import {
  REFERRAL_CODES,
  SELLER_REFERRAL_REPOSITORY,
  type ReferralCodes,
  type SellerReferralRepository,
} from '../application/ports/seller-referral.repository';
import { OFFER_SPEND, type OfferSpend } from '../application/ports/offer-spend';
import { ConfigMarketingPolicy } from './config-marketing-policy';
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
import { PrismaOccasionDatesRepository } from './prisma-occasion-dates.repository';
import { PrismaSourceRepository } from './prisma-source.repository';
import { PromotionsCampaignOffers } from './promotions-campaign-offers';
import { PromotionsOfferSpend } from './promotions-offer-spend';
import { ServiceAreaDeliveryZones } from './service-area-delivery-zones';
import { StorefrontCampaignContent } from './storefront-campaign-content';

/** Binds the ports of marketing. Only this layer may reach `PrismaService` and other modules. */
export const marketingProviders: readonly FactoryProvider[] = [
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
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketingPolicy => new ConfigMarketingPolicy(markets),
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
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
];
