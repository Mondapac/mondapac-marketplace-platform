import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  MEMBERSHIPS_FACADE,
  MEMBERSHIPS_REWARDS_FACADE,
  MembershipsModule,
  type MembershipsFacade,
  type MembershipsRewardsFacade,
} from '../memberships';
import { BUYER_PLANS } from './application/ports/buyer-plans';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import { FacadeBuyerPlans } from './infrastructure/facade-buyer-plans';
import { FacadePlanRewardMaker } from './infrastructure/facade-plan-reward-maker';
import type { LateBoundBuyerPlans } from './infrastructure/late-bound-buyer-plans';
import type { LateBoundRewardMakers } from './infrastructure/late-bound-reward-makers';
import { LoyaltyModule } from './loyalty.module';

/**
 * Has memberships give the PLAN rewards: months of a level of the buyers' club (marketing PR 6.3), and
 * binds what the buyer's own pages ask of memberships (PR 6.4). Registered in `BINDING_MODULES` in `modules/index.ts`, like `LoyaltyCreditRewardModule`.
 */
@Module({ imports: [LoyaltyModule, MembershipsModule] })
export class LoyaltyPlanRewardModule implements OnModuleInit {
  constructor(
    @Inject(REWARD_MAKERS) private readonly makers: LateBoundRewardMakers,
    @Inject(BUYER_PLANS) private readonly plans: LateBoundBuyerPlans,
    @Inject(MEMBERSHIPS_FACADE) private readonly memberships: MembershipsFacade,
    @Inject(MEMBERSHIPS_REWARDS_FACADE) private readonly rewards: MembershipsRewardsFacade,
  ) {}

  onModuleInit(): void {
    this.makers.bind('PLAN', new FacadePlanRewardMaker(this.rewards));
    this.plans.bind(new FacadeBuyerPlans(this.memberships, this.rewards));
  }
}
