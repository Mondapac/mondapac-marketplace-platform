import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  MEMBERSHIPS_REWARDS_FACADE,
  MembershipsModule,
  type MembershipsRewardsFacade,
} from '../memberships';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import { FacadePlanRewardMaker } from './infrastructure/facade-plan-reward-maker';
import type { LateBoundRewardMakers } from './infrastructure/late-bound-reward-makers';
import { LoyaltyModule } from './loyalty.module';

/**
 * Has memberships give the PLAN rewards: months of a level of the buyers' club (marketing PR 6.3).
 * Registered in `BINDING_MODULES` in `modules/index.ts`, like `LoyaltyCreditRewardModule`.
 */
@Module({ imports: [LoyaltyModule, MembershipsModule] })
export class LoyaltyPlanRewardModule implements OnModuleInit {
  constructor(
    @Inject(REWARD_MAKERS) private readonly makers: LateBoundRewardMakers,
    @Inject(MEMBERSHIPS_REWARDS_FACADE) private readonly memberships: MembershipsRewardsFacade,
  ) {}

  onModuleInit(): void {
    this.makers.bind('PLAN', new FacadePlanRewardMaker(this.memberships));
  }
}
