import type { FactoryProvider } from '@nestjs/common';
import {
  WALLET_WORK_QUEUE_COUNT_READER,
  type WalletWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { PrismaWalletWorkQueueCountReader } from './prisma-work-queue-count.reader';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  ADMIN_CREDIT_REPOSITORY,
  type AdminCreditRepository,
} from '../application/ports/admin-credit.repository';
import {
  ADMIN_CREDIT_LIST_READER,
  type AdminCreditListReader,
} from '../application/ports/admin-credit-list.reader';
import {
  ADMIN_CREDIT_REPORT_READER,
  POINTS_CREDIT_READER,
  type AdminCreditReportReader,
  type PointsCreditReader,
} from '../application/ports/admin-credit-report.reader';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRepository,
} from '../application/ports/market-setting.repository';
import {
  CREDIT_SETTLEMENT_REPOSITORY,
  type CreditSettlementRepository,
} from '../application/ports/credit-settlement.repository';
import { OWN_CREDIT_READER, type OwnCreditReader } from '../application/ports/own-credit.reader';
import {
  WALLET_LIMITS_READER,
  WALLET_POLICY,
  type WalletLimitsReader,
  type WalletPolicy,
} from '../application/ports/wallet-policy';
import { WALLET_REPOSITORY, type WalletRepository } from '../application/ports/wallet.repository';
import {
  WALLET_LIMIT_REPOSITORY,
  type WalletLimitRepository,
} from '../application/ports/wallet-limit.repository';
import { WALLET_ADMINS, type WalletAdmins } from '../application/ports/wallet-admins';
import { storedWalletLimits } from '../application/wallet-limits-flow';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { IdentityWalletAdmins } from './identity-wallet-admins';
import { ConfigWalletPolicy } from './config-wallet-policy';
import { PrismaAdminCreditListReader } from './prisma-admin-credit-list.reader';
import { PrismaAdminCreditReportReader } from './prisma-admin-credit-report.reader';
import { PrismaPointsCreditReader } from './prisma-points-credit.reader';
import { PrismaAdminCreditRepository } from './prisma-admin-credit.repository';
import { PrismaCreditSettlementRepository } from './prisma-credit-settlement.repository';
import { PrismaMarketSettingRepository } from './prisma-market-setting.repository';
import { PrismaOwnCreditReader } from './prisma-own-credit.reader';
import { PrismaWalletLimitRepository } from './prisma-wallet-limit.repository';
import { PrismaWalletRepository } from './prisma-wallet.repository';

/** Binds the ports of wallet. Only this layer may reach `PrismaService`. */
export const walletProviders: readonly FactoryProvider[] = [
  {
    provide: WALLET_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WalletWorkQueueCountReader =>
      new PrismaWalletWorkQueueCountReader(prisma),
  },
  {
    provide: WALLET_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): WalletRepository =>
      new PrismaWalletRepository(prisma, ids),
  },
  {
    provide: MARKET_SETTING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketSettingRepository =>
      new PrismaMarketSettingRepository(prisma),
  },
  {
    provide: ADMIN_CREDIT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminCreditRepository =>
      new PrismaAdminCreditRepository(prisma),
  },
  {
    provide: CREDIT_SETTLEMENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CreditSettlementRepository =>
      new PrismaCreditSettlementRepository(prisma),
  },
  {
    provide: ADMIN_CREDIT_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminCreditListReader =>
      new PrismaAdminCreditListReader(prisma),
  },
  {
    provide: OWN_CREDIT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OwnCreditReader => new PrismaOwnCreditReader(prisma),
  },
  {
    provide: ADMIN_CREDIT_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminCreditReportReader =>
      new PrismaAdminCreditReportReader(prisma),
  },
  {
    provide: POINTS_CREDIT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PointsCreditReader => new PrismaPointsCreditReader(prisma),
  },
  {
    // The super list export (CSV and XLSX): every cell a string value, never a formula.
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: WALLET_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): WalletPolicy => new ConfigWalletPolicy(markets),
  },
  {
    provide: WALLET_LIMITS_READER,
    inject: [WALLET_LIMIT_REPOSITORY, WALLET_POLICY],
    useFactory: (repository: WalletLimitRepository, policy: WalletPolicy): WalletLimitsReader =>
      storedWalletLimits(repository, policy),
  },
  {
    provide: WALLET_LIMIT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WalletLimitRepository =>
      new PrismaWalletLimitRepository(prisma),
  },
  {
    provide: WALLET_ADMINS,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): WalletAdmins => new IdentityWalletAdmins(identity),
  },
];
