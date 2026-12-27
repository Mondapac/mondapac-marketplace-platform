import type { FactoryProvider } from '@nestjs/common';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRepository,
} from '../application/ports/market-setting.repository';
import {
  BLOCKED_WORD_REPOSITORY,
  type BlockedWordRepository,
} from '../application/ports/blocked-word.repository';
import {
  TAX_SETTING_PROPOSAL_REPOSITORY,
  type TaxSettingProposalRepository,
} from '../application/ports/tax-setting-proposal.repository';
import {
  LAW_RULE_REPOSITORY,
  type LawRuleRepository,
} from '../application/ports/law-rule.repository';
import {
  LAW_RULE_PROPOSAL_REPOSITORY,
  type LawRuleProposalRepository,
} from '../application/ports/law-rule-proposal.repository';
import { PrismaLawRuleProposalRepository } from './prisma-law-rule-proposal.repository';
import { PrismaLawRuleRepository } from './prisma-law-rule.repository';
import { PrismaTaxSettingProposalRepository } from './prisma-tax-setting-proposal.repository';
import { PrismaMarketSettingRepository } from './prisma-market-setting.repository';
import { PrismaBlockedWordRepository } from './prisma-blocked-word.repository';

/** Binds the ports of settings. Only this layer may reach `PrismaService`. */
export const settingsProviders: readonly FactoryProvider[] = [
  {
    provide: MARKET_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketSettingRepository =>
      new PrismaMarketSettingRepository(prisma),
  },
  {
    provide: TAX_SETTING_PROPOSAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TaxSettingProposalRepository =>
      new PrismaTaxSettingProposalRepository(prisma),
  },
  {
    provide: LAW_RULE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LawRuleRepository => new PrismaLawRuleRepository(prisma),
  },
  {
    provide: LAW_RULE_PROPOSAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LawRuleProposalRepository =>
      new PrismaLawRuleProposalRepository(prisma),
  },
  {
    provide: BLOCKED_WORD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BlockedWordRepository =>
      new PrismaBlockedWordRepository(prisma),
  },
];
