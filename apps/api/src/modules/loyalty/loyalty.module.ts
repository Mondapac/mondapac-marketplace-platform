import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { PrismaService } from '../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { ForgetPointsBuyer } from './application/use-cases/forget-points-buyer.use-case';
import { LOYALTY_PRIVACY_FACADE, type LoyaltyPrivacyFacade } from './contracts';
import { PrismaPointsRepository } from './infrastructure/prisma-points.repository';

/**
 * The points program's ledger (marketing plan section 10; ADR-0065): it counts points and nothing
 * else. A leaf: it imports no other module, because the modules it needs answers from reach the ones
 * that will ask it. Nothing gives points yet (marketing PR 6.1, part 2).
 */
@Module({
  imports: [PersistenceModule],
  providers: [
    {
      provide: POINTS_REPOSITORY,
      inject: [PrismaService, ID_GENERATOR],
      useFactory: (prisma: PrismaService, ids: IdGenerator): PointsRepository =>
        new PrismaPointsRepository(prisma, ids),
    },
    {
      provide: ForgetPointsBuyer,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, POINTS_REPOSITORY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        clock: Clock,
      ) => new ForgetPointsBuyer(gate, { unitOfWork, points, clock }),
    },
    {
      provide: LOYALTY_PRIVACY_FACADE,
      inject: [ForgetPointsBuyer],
      useFactory: (forget: ForgetPointsBuyer): LoyaltyPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
  ],
  exports: [LOYALTY_PRIVACY_FACADE, POINTS_REPOSITORY],
})
export class LoyaltyModule {}
