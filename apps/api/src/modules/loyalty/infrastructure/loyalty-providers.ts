import type { FactoryProvider } from '@nestjs/common';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { POINTS_REPOSITORY, type PointsRepository } from '../application/ports/points.repository';
import { PROGRAM_PEERS } from '../application/ports/program-peers';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { ConfigLoyaltyPolicy } from './config-loyalty-policy';
import { LateBoundProgramPeers } from './late-bound-program-peers';
import { PrismaPointsRepository } from './prisma-points.repository';
import { PrismaProgramRepository } from './prisma-program.repository';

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
    provide: PROGRAM_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigLoyaltyPolicy(markets),
  },
  { provide: PROGRAM_PEERS, useFactory: () => new LateBoundProgramPeers() },
];
