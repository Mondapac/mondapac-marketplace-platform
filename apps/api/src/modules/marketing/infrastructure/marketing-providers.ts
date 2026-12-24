import type { FactoryProvider } from '@nestjs/common';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { PROMOTIONS_CAMPAIGN_FACADE, type PromotionsCampaignFacade } from '../../promotions';
import { CAMPAIGN_OFFERS, type CampaignOffers } from '../application/ports/campaign-offers';
import {
  CAMPAIGN_LINK_REPOSITORY,
  type CampaignLinkRepository,
} from '../application/ports/campaign-link.repository';
import {
  CAMPAIGN_REPOSITORY,
  type CampaignRepository,
} from '../application/ports/campaign.repository';
import { MARKETING_POLICY, type MarketingPolicy } from '../application/ports/marketing-policy';
import {
  OCCASION_DATES_REPOSITORY,
  type OccasionDatesRepository,
} from '../application/ports/occasion-dates.repository';
import { OFFER_SPEND, type OfferSpend } from '../application/ports/offer-spend';
import { ConfigMarketingPolicy } from './config-marketing-policy';
import { PrismaCampaignLinkRepository } from './prisma-campaign-link.repository';
import { PrismaCampaignRepository } from './prisma-campaign.repository';
import { PrismaOccasionDatesRepository } from './prisma-occasion-dates.repository';
import { PromotionsCampaignOffers } from './promotions-campaign-offers';
import { PromotionsOfferSpend } from './promotions-offer-spend';

/** Binds the ports of marketing. Only this layer may reach `PrismaService` and promotions. */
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
    provide: MARKETING_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketingPolicy => new ConfigMarketingPolicy(markets),
  },
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
];
