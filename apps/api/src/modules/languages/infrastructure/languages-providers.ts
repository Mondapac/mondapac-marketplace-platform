import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MARKET_DEFAULT_LANGUAGE,
  type MarketDefaultLanguage,
} from '../application/ports/market-default-language';
import {
  MARKET_LANGUAGE_REPOSITORY,
  type MarketLanguageRepository,
} from '../application/ports/market-language.repository';
import {
  PENDING_PUBLISH_GATE,
  PUBLISH_GATE,
  type PublishGate,
} from '../application/ports/publish-gate';
import { ConfigMarketDefaultLanguage } from './config-market-default-language';
import { PrismaMarketLanguageRepository } from './prisma-market-language.repository';

/** Binds the ports of languages. Only this layer may reach `PrismaService`. */
export const languagesProviders: readonly FactoryProvider[] = [
  {
    provide: MARKET_LANGUAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketLanguageRepository =>
      new PrismaMarketLanguageRepository(prisma),
  },
  {
    provide: MARKET_DEFAULT_LANGUAGE,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketDefaultLanguage =>
      new ConfigMarketDefaultLanguage(markets),
  },
  {
    // Fail closed until build phase 10 brings the full gate.
    provide: PUBLISH_GATE,
    useFactory: (): PublishGate => PENDING_PUBLISH_GATE,
  },
];
