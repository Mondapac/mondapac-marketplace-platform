import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { CONSENT_POLICY, type ConsentPolicy } from '../application/ports/consent-policy';
import {
  MARKETING_CONSENT_REPOSITORY,
  type MarketingConsentRepository,
} from '../application/ports/marketing-consent.repository';
import { ConfigConsentPolicy } from './config-consent-policy';
import { PrismaMarketingConsentRepository } from './prisma-marketing-consent.repository';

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
];
