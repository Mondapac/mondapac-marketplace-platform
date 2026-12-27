import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  BUYER_TERMS_REPOSITORY,
  type BuyerTermsRepository,
} from '../application/ports/buyer-terms.repository';
import { CONSENT_POLICY, type ConsentPolicy } from '../application/ports/consent-policy';
import {
  MARKETING_CONSENT_REPOSITORY,
  type MarketingConsentRepository,
} from '../application/ports/marketing-consent.repository';
import {
  SELLER_ACCEPTANCE_REPOSITORY,
  type SellerAcceptanceRepository,
} from '../application/ports/seller-acceptance.repository';
import {
  LEGAL_PAGE_VERSIONS,
  type LegalPageVersionsRegistry,
} from '../contracts/legal-page-versions';
import { ConfigConsentPolicy } from './config-consent-policy';
import { PageVersionsRegistry } from './legal-page-versions-registry';
import { PrismaBuyerTermsRepository } from './prisma-buyer-terms.repository';
import { PrismaMarketingConsentRepository } from './prisma-marketing-consent.repository';
import { PrismaSellerAcceptanceRepository } from './prisma-seller-acceptance.repository';

/** Binds the ports of legal. Only this layer may reach `PrismaService`. */
export const legalProviders: readonly FactoryProvider[] = [
  {
    provide: MARKETING_CONSENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketingConsentRepository =>
      new PrismaMarketingConsentRepository(prisma),
  },
  {
    provide: CONSENT_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): ConsentPolicy => new ConfigConsentPolicy(markets),
  },
  {
    provide: SELLER_ACCEPTANCE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerAcceptanceRepository =>
      new PrismaSellerAcceptanceRepository(prisma),
  },
  {
    provide: BUYER_TERMS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BuyerTermsRepository =>
      new PrismaBuyerTermsRepository(prisma),
  },
  {
    provide: LEGAL_PAGE_VERSIONS,
    inject: [],
    useFactory: (): LegalPageVersionsRegistry => new PageVersionsRegistry(),
  },
];
