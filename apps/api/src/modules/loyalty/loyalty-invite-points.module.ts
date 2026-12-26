import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { GiveInvitePoints } from './application/use-cases/give-invite-points.use-case';
import { LoyaltyModule } from './loyalty.module';
import { invitePointsSubscriptions } from './presentation/subscribers/invite-points.subscriptions';

/**
 * Gives the points of rewarded referrals from promotions' event (marketing PR 6.7). A module of its own
 * because promotions imports `LoyaltyModule`. Registered in `BINDING_MODULES` in `modules/index.ts` and
 * not exported from the entry point, like `LoyaltyOrderEventsModule`.
 */
@Module({
  imports: [LoyaltyModule],
  providers: [
    {
      provide: GiveInvitePoints,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, POINTS_REPOSITORY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        clock: Clock,
      ) => new GiveInvitePoints(gate, { unitOfWork, points, clock }),
    },
    registerSubscriptionsFrom('loyalty', [GiveInvitePoints], (give: GiveInvitePoints) =>
      invitePointsSubscriptions(give),
    ),
  ],
})
export class LoyaltyInvitePointsModule {}
