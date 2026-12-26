import { Inject, Module, type FactoryProvider, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_FACADE,
  CATALOG_INDEX_FACADE,
  CatalogModule,
  type CatalogFacade,
  type CatalogIndexFacade,
} from '../catalog';
import {
  COMMISSION_PAYOUTS_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsFacade,
} from '../commission-payouts';
import { CUSTOMERS_READ_FACADE, CustomersModule, type CustomersReadFacade } from '../customers';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import { MEMBERSHIPS_FACADE, MembershipsModule, type MembershipsFacade } from '../memberships';
import {
  ORDERING_PURCHASES_FACADE,
  OrderingModule,
  type OrderingPurchasesFacade,
} from '../ordering';
import type { PurchasePointsDependencies } from './application/loyalty-dependencies';
import {
  ACTIVITY_REPOSITORY,
  type ActivityRepository,
} from './application/ports/activity.repository';
import { BUYER_PAST } from './application/ports/buyer-past';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { SHOP_POINTS_GATE, type ShopPointsGate } from './application/ports/shop-points-gate';
import {
  SHOP_POINTS_REPOSITORY,
  type ShopPointsRepository,
} from './application/ports/shop-points.repository';
import { EarnOrderPoints } from './application/use-cases/earn-order-points.use-case';
import { SettleDuePoints } from './application/use-cases/settle-due-points.use-case';
import { SettleOrderPoints } from './application/use-cases/settle-order-points.use-case';
import { SweepPoints } from './application/use-cases/sweep-points.use-case';
import { ConfigLoyaltyPolicy } from './infrastructure/config-loyalty-policy';
import { FacadeBuyerPast } from './infrastructure/facade-buyer-past';
import { FacadePurchasePeers } from './infrastructure/facade-purchase-peers';
import type { LateBoundBuyerPast } from './infrastructure/late-bound-buyer-past';
import { LoyaltyModule } from './loyalty.module';
import { purchasePointsJobs } from './presentation/jobs/purchase-points.jobs';
import { purchasePointsSubscriptions } from './presentation/subscribers/purchase-points.subscriptions';

const PURCHASE_POINTS_DEPENDENCIES = Symbol('PURCHASE_POINTS_DEPENDENCIES');

/**
 * Gives the points of a purchase from ordering's events (marketing PR 6.1), with those of activities
 * and missions (PR 6.5), and binds what the buyer's page asks customers. A module of its own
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
    CatalogModule,
    CustomersModule,
  ],
  providers: [
    {
      provide: PURCHASE_POINTS_DEPENDENCIES,
      inject: [
        UNIT_OF_WORK,
        POINTS_REPOSITORY,
        ACTIVITY_REPOSITORY,
        SHOP_POINTS_REPOSITORY,
        SHOP_POINTS_GATE,
        ID_GENERATOR,
        CLOCK,
        MarketRegistry,
        ORDERING_PURCHASES_FACADE,
        COMMISSION_PAYOUTS_FACADE,
        IDENTITY_FACADE,
        MEMBERSHIPS_FACADE,
        CATALOG_FACADE,
        CATALOG_INDEX_FACADE,
        CUSTOMERS_READ_FACADE,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        activities: ActivityRepository,
        shopPoints: ShopPointsRepository,
        shopGate: ShopPointsGate,
        ids: IdGenerator,
        clock: Clock,
        markets: MarketRegistry,
        ordering: OrderingPurchasesFacade,
        payouts: CommissionPayoutsFacade,
        identity: IdentityFacade,
        memberships: MembershipsFacade,
        catalog: CatalogFacade,
        index: CatalogIndexFacade,
        customers: CustomersReadFacade,
      ): PurchasePointsDependencies => ({
        unitOfWork,
        points,
        activities,
        shopPoints,
        shopGate,
        ids,
        clock,
        policy: new ConfigLoyaltyPolicy(markets),
        peers: new FacadePurchasePeers(
          ordering,
          payouts,
          identity,
          memberships,
          {
            offerPrimaryCategories: (context, ids) => catalog.offerPrimaryCategories(context, ids),
            offerSellUnits: (context, ids) => catalog.offerSellUnits(context, ids),
            categoryTree: (context) => index.categoryTree(context),
          },
          customers,
        ),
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
export class LoyaltyOrderEventsModule implements OnModuleInit {
  constructor(
    @Inject(BUYER_PAST) private readonly past: LateBoundBuyerPast,
    @Inject(CUSTOMERS_READ_FACADE) private readonly customers: CustomersReadFacade,
    @Inject(IDENTITY_FACADE) private readonly identity: IdentityFacade,
  ) {}

  onModuleInit(): void {
    this.past.bind(new FacadeBuyerPast(this.customers, this.identity));
  }
}
