import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import {
  ORDERING_PURCHASES_FACADE,
  OrderingModule,
  type OrderingPurchasesFacade,
} from '../ordering';
import { PAYMENTS_FACADE, PaymentsModule, type PaymentsFacade } from '../payments';
import type { BuyerChecks } from './application/ports/buyer-checks';
import { PROGRAM_POLICY } from './application/ports/loyalty-policy';
import { POINTS_REPOSITORY } from './application/ports/points.repository';
import { REDEMPTION_REPOSITORY } from './application/ports/redemption.repository';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import type { MakeRewardDependencies } from './application/redemption-dependencies';
import { FinishRedemptions } from './application/use-cases/finish-redemptions.use-case';
import { MakeRedeemedReward } from './application/use-cases/make-redeemed-reward.use-case';
import { FacadeBuyerChecks } from './infrastructure/facade-buyer-checks';
import { LoyaltyModule } from './loyalty.module';
import { redemptionJobs } from './presentation/jobs/redemption.jobs';
import { redemptionSubscriptions } from './presentation/subscribers/redemption.subscriptions';

const BUYER_CHECKS = Symbol('BUYER_CHECKS');

/**
 * Makes the rewards buyers turned points into (marketing PR 6.3), as the system. A module of its own
 * because `LoyaltyModule` stays a leaf. Who makes a kind of reward is bound by a module per kind, like
 * `LoyaltyCreditRewardModule`. Registered in `BINDING_MODULES` in `modules/index.ts` and not exported
 * from the entry point, like `LoyaltyOrderEventsModule`.
 */
@Module({
  imports: [LoyaltyModule, IdentityModule, OrderingModule, PaymentsModule],
  providers: [
    {
      provide: BUYER_CHECKS,
      inject: [IDENTITY_FACADE, ORDERING_PURCHASES_FACADE, PAYMENTS_FACADE, CLOCK],
      useFactory: (
        identity: IdentityFacade,
        ordering: OrderingPurchasesFacade,
        payments: PaymentsFacade,
        clock: Clock,
      ): BuyerChecks => new FacadeBuyerChecks(identity, ordering, payments, clock),
    },
    ...[MakeRedeemedReward, FinishRedemptions].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        POINTS_REPOSITORY,
        REDEMPTION_REPOSITORY,
        PROGRAM_POLICY,
        REWARD_MAKERS,
        BUYER_CHECKS,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: MakeRewardDependencies['unitOfWork'],
        points: MakeRewardDependencies['points'],
        redemptions: MakeRewardDependencies['redemptions'],
        policy: MakeRewardDependencies['policy'],
        makers: MakeRewardDependencies['makers'],
        checks: BuyerChecks,
        clock: Clock,
      ) => new type(gate, { unitOfWork, points, redemptions, policy, makers, checks, clock }),
    })),
    registerSubscriptionsFrom('loyalty', [MakeRedeemedReward], (make: MakeRedeemedReward) =>
      redemptionSubscriptions(make),
    ),
    registerJobsFrom('loyalty', [FinishRedemptions], (finish: FinishRedemptions) =>
      redemptionJobs(finish),
    ),
  ],
})
export class LoyaltyRedemptionModule {}
