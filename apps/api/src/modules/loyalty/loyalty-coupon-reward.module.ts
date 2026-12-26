import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  PROMOTIONS_POINTS_FACADE,
  PromotionsModule,
  type PromotionsPointsFacade,
} from '../promotions';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import { FacadeCouponRewardMaker } from './infrastructure/facade-coupon-reward-maker';
import type { LateBoundRewardMakers } from './infrastructure/late-bound-reward-makers';
import { LoyaltyModule } from './loyalty.module';

/** Has promotions make the COUPON and FREE_DELIVERY rewards (marketing PR 6.3). */
@Module({ imports: [LoyaltyModule, PromotionsModule] })
export class LoyaltyCouponRewardModule implements OnModuleInit {
  constructor(
    @Inject(REWARD_MAKERS) private readonly makers: LateBoundRewardMakers,
    @Inject(PROMOTIONS_POINTS_FACADE) private readonly promotions: PromotionsPointsFacade,
  ) {}

  onModuleInit(): void {
    this.makers.bind('COUPON', new FacadeCouponRewardMaker(this.promotions));
    this.makers.bind('FREE_DELIVERY', new FacadeCouponRewardMaker(this.promotions));
  }
}
