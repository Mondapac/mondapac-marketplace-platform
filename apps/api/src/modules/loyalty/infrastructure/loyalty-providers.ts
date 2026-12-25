import type { FactoryProvider } from '@nestjs/common';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { POINTS_REPOSITORY, type PointsRepository } from '../application/ports/points.repository';
import { PrismaPointsRepository } from './prisma-points.repository';

/** The adapters of `LoyaltyModule` on the database. */
export const loyaltyInfrastructure: readonly FactoryProvider[] = [
  {
    provide: POINTS_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): PointsRepository =>
      new PrismaPointsRepository(prisma, ids),
  },
];
