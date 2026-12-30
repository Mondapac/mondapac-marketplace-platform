import type { FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { NOTICE_PERIOD, type NoticePeriod } from '../application/ports/notice-period';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { FacadeNoticePeriod } from './facade-notice-period';
import { ACTIVITY_REPOSITORY } from '../application/ports/activity.repository';
import { BUYER_PAST } from '../application/ports/buyer-past';
import { BUYER_PLANS } from '../application/ports/buyer-plans';
import { CORRECTIONS_REPOSITORY } from '../application/ports/corrections.repository';
import { MEMBER_PEERS } from '../application/ports/member-peers';
import { MEMBER_POINTS_READER } from '../application/ports/member-points.reader';
import { POINTS_REPOSITORY, type PointsRepository } from '../application/ports/points.repository';
import { PROGRAM_PEERS } from '../application/ports/program-peers';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { REDEMPTION_REPOSITORY } from '../application/ports/redemption.repository';
import { REWARD_MAKERS } from '../application/ports/reward-makers';
import { SHOP_POINTS_GATE } from '../application/ports/shop-points-gate';
import { SHOP_POINTS_REPOSITORY } from '../application/ports/shop-points.repository';
import { ClosedShopPointsGate } from './closed-shop-points-gate';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import { ConfigLoyaltyPolicy } from './config-loyalty-policy';
import { LateBoundBuyerPast } from './late-bound-buyer-past';
import { LateBoundBuyerPlans } from './late-bound-buyer-plans';
import { LateBoundMemberPeers } from './late-bound-member-peers';
import { LateBoundProgramPeers } from './late-bound-program-peers';
import { LateBoundRewardMakers } from './late-bound-reward-makers';
import { PrismaActivityRepository } from './prisma-activity.repository';
import { PrismaCorrectionsRepository } from './prisma-corrections.repository';
import { PrismaMemberPointsReader } from './prisma-member-points.reader';
import { PrismaPointsRepository } from './prisma-points.repository';
import { PrismaProgramRepository } from './prisma-program.repository';
import { PrismaRedemptionRepository } from './prisma-redemption.repository';
import { PrismaShopPointsRepository } from './prisma-shop-points.repository';
import { pointsLimitRepository, StoredLoyaltyPolicy } from './stored-loyalty-policy';

/** The adapters of `LoyaltyModule`. */
export const loyaltyInfrastructure: readonly FactoryProvider[] = [
  {
    provide: POINTS_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): PointsRepository =>
      new PrismaPointsRepository(prisma, ids),
  },
  {
    provide: PROGRAM_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaProgramRepository(prisma),
  },
  {
    provide: NOTICE_PERIOD,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): NoticePeriod => new FacadeNoticePeriod(settings),
  },
  {
    provide: PROGRAM_POLICY,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE, PrismaService, UNIT_OF_WORK, CLOCK],
    useFactory: (
      markets: MarketRegistry,
      tax: AdviserTopicsFacade,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) =>
      new StoredLoyaltyPolicy(
        markets,
        new ConfigLoyaltyPolicy(markets, tax),
        pointsLimitRepository(prisma),
        unitOfWork,
        clock,
      ),
  },
  {
    provide: REDEMPTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaRedemptionRepository(prisma),
  },
  {
    provide: ACTIVITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaActivityRepository(prisma),
  },
  {
    provide: CORRECTIONS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCorrectionsRepository(prisma),
  },
  {
    provide: MEMBER_POINTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaMemberPointsReader(prisma),
  },
  {
    provide: SHOP_POINTS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaShopPointsRepository(prisma),
  },
  { provide: SHOP_POINTS_GATE, useFactory: () => new ClosedShopPointsGate() },
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
  { provide: MEMBER_PEERS, useFactory: () => new LateBoundMemberPeers() },
  { provide: BUYER_PAST, useFactory: () => new LateBoundBuyerPast() },
  { provide: REWARD_MAKERS, useFactory: () => new LateBoundRewardMakers() },
  { provide: BUYER_PLANS, useFactory: () => new LateBoundBuyerPlans() },
  { provide: PROGRAM_PEERS, useFactory: () => new LateBoundProgramPeers() },
];
