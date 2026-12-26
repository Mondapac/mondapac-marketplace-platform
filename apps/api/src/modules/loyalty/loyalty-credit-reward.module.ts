import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { WALLET_FACADE, WalletModule, type WalletFacade } from '../wallet';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import { FacadeCreditRewardMaker } from './infrastructure/facade-credit-reward-maker';
import type { LateBoundRewardMakers } from './infrastructure/late-bound-reward-makers';
import { LoyaltyModule } from './loyalty.module';

/**
 * Has the wallet make the STORE_CREDIT rewards (marketing PR 6.3). The model for the other kinds: one
 * module per kind of owner, registered in `BINDING_MODULES` in `modules/index.ts`.
 */
@Module({ imports: [LoyaltyModule, WalletModule] })
export class LoyaltyCreditRewardModule implements OnModuleInit {
  constructor(
    @Inject(REWARD_MAKERS) private readonly makers: LateBoundRewardMakers,
    @Inject(WALLET_FACADE) private readonly wallet: WalletFacade,
  ) {}

  onModuleInit(): void {
    this.makers.bind('STORE_CREDIT', new FacadeCreditRewardMaker(this.wallet));
  }
}
