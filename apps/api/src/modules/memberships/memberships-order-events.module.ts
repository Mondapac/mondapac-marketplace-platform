import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import { COUNTING_PEERS } from './application/ports/delivered-purchases';
import { BUYER_DIRECTORY } from './application/ports/member-directory';
import { CountClubOrder } from './application/use-cases/count-club-order.use-case';
import { ReconcileClubOrders } from './application/use-cases/reconcile-club-orders.use-case';
import {
  FacadeBuyerAccounts,
  FacadeDeliveredPurchases,
} from './infrastructure/counting/facade-delivered-purchases';
import { FacadeBuyerDirectory } from './infrastructure/facade-buyer-directory';
import type { LateBoundBuyerDirectory } from './infrastructure/late-bound-buyer-directory';
import type { LateBoundCountingPeers } from './infrastructure/counting/late-bound-counting-peers';
import { MembershipsModule } from './memberships.module';
import { reconcileClubOrdersJob } from './presentation/jobs/reconcile-club-orders.job';
import { clubCountingSubscriptions } from './presentation/subscribers/club-counting.subscriptions';

/**
 * Feeds the buyer club's order counting from ordering's events and facade, and gives the Members list
 * the buyers' names from identity. It is a module of its
 * own because memberships must never import ordering: ordering imports promotions, and promotions
 * will ask memberships for a buyer's level. Kept out of `MembershipsModule` and the memberships
 * entry point, so no file cycle forms (like `PromotionsOrderEventsModule`). Registered in
 * `BINDING_MODULES` in `modules/index.ts`. Counting runs whether or not the club is on.
 */
@Module({
  imports: [MembershipsModule, OrderingModule, IdentityModule],
  providers: [
    registerSubscriptionsFrom('memberships', [CountClubOrder], (count: CountClubOrder) =>
      clubCountingSubscriptions(count),
    ),
    registerJobsFrom('memberships', [ReconcileClubOrders], (reconcile: ReconcileClubOrders) => [
      reconcileClubOrdersJob(reconcile),
    ]),
  ],
})
export class MembershipsOrderEventsModule implements OnModuleInit {
  constructor(
    @Inject(COUNTING_PEERS) private readonly peers: LateBoundCountingPeers,
    @Inject(BUYER_DIRECTORY) private readonly buyers: LateBoundBuyerDirectory,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
    @Inject(IDENTITY_FACADE) private readonly identity: IdentityFacade,
  ) {}

  onModuleInit(): void {
    this.peers.bind({
      purchases: new FacadeDeliveredPurchases(this.ordering),
      accounts: new FacadeBuyerAccounts(this.identity),
    });
    this.buyers.bind(new FacadeBuyerDirectory(this.identity));
  }
}
