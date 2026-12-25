import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  COMMISSION_PAYOUTS_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsFacade,
} from '../commission-payouts';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import { MEMBERSHIPS_FACADE, MembershipsModule, type MembershipsFacade } from '../memberships';
import {
  ORDERING_PURCHASES_FACADE,
  OrderingModule,
  type OrderingPurchasesFacade,
} from '../ordering';
import type { PurchasePointsDependencies } from './application/loyalty-dependencies';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { EarnOrderPoints } from './application/use-cases/earn-order-points.use-case';
import { SettleDuePoints } from './application/use-cases/settle-due-points.use-case';
import { SettleOrderPoints } from './application/use-cases/settle-order-points.use-case';
import { SweepPoints } from './application/use-cases/sweep-points.use-case';
import { ConfigLoyaltyPolicy } from './infrastructure/config-loyalty-policy';
import { FacadePurchasePeers } from './infrastructure/facade-purchase-peers';
import { LoyaltyModule } from './loyalty.module';
import { purchasePointsJobs } from './presentation/jobs/purchase-points.jobs';
import { purchasePointsSubscriptions } from './presentation/subscribers/purchase-points.subscriptions';

const PURCHASE_POINTS_DEPENDENCIES = Symbol('PURCHASE_POINTS_DEPENDENCIES');

/**
 * Gives the points of a purchase from ordering's events (marketing PR 6.1). A module of its own
 * because `LoyaltyModule` stays a leaf: customers imports it, and ordering, which this needs, imports
 * customers. Registered in `BINDING_MODULES` in `modules/index.ts` and not exported from the entry
 * point, so no file cycle forms (like `PromotionsOrderEventsModule`).
 */
@Module({
  imports: [
    LoyaltyModule,
    OrderingModule,
    CommissionPayoutsModule,
    IdentityModule,
    MembershipsModule,
  ],
  providers: [
    {
      provide: PURCHASE_POINTS_DEPENDENCIES,
      inject: [
        UNIT_OF_WORK,
        POINTS_REPOSITORY,
        CLOCK,
        MarketRegistry,
        ORDERING_PURCHASES_FACADE,
        COMMISSION_PAYOUTS_FACADE,
        IDENTITY_FACADE,
        MEMBERSHIPS_FACADE,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        clock: Clock,
        markets: MarketRegistry,
        ordering: OrderingPurchasesFacade,
        payouts: CommissionPayoutsFacade,
        identity: IdentityFacade,
        memberships: MembershipsFacade,
      ): PurchasePointsDependencies => ({
        unitOfWork,
        points,
        clock,
        policy: new ConfigLoyaltyPolicy(markets),
        peers: new FacadePurchasePeers(ordering, payouts, identity, memberships),
      }),
    },
    ...[EarnOrderPoints, SettleOrderPoints, SettleDuePoints, SweepPoints].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, PURCHASE_POINTS_DEPENDENCIES],
        useFactory: (gate: UseCaseGate, deps: PurchasePointsDependencies) => new type(gate, deps),
      }),
    ),
    registerSubscriptionsFrom(
      'loyalty',
      [EarnOrderPoints, SettleOrderPoints],
      (earn: EarnOrderPoints, settle: SettleOrderPoints) =>
        purchasePointsSubscriptions(earn, settle),
    ),
    registerJobsFrom(
      'loyalty',
      [SettleDuePoints, SweepPoints],
      (settle: SettleDuePoints, sweep: SweepPoints) => purchasePointsJobs(settle, sweep),
    ),
  ],
})
export class LoyaltyOrderEventsModule {}
