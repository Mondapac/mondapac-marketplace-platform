import type { FactoryProvider } from '@nestjs/common';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRepository,
} from '../application/ports/market-setting.repository';
import {
  REVIEWS_BLOCKED_WORD_REPOSITORY,
  type ReviewsBlockedWordRepository,
} from '../application/ports/reviews-blocked-word.repository';
import { PrismaMarketSettingRepository } from './prisma-market-setting.repository';
import { PrismaReviewsBlockedWordRepository } from './prisma-reviews-blocked-word.repository';

/** Binds the ports of settings. Only this layer may reach `PrismaService`. */
export const settingsProviders: readonly FactoryProvider[] = [
  {
    provide: MARKET_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketSettingRepository =>
      new PrismaMarketSettingRepository(prisma),
  },
  {
    provide: REVIEWS_BLOCKED_WORD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReviewsBlockedWordRepository =>
      new PrismaReviewsBlockedWordRepository(prisma),
  },
];
