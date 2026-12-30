import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { ListsModule } from '../lists';
import {
  ACTIVITY_REPOSITORY,
  type ActivityRepository,
} from './application/ports/activity.repository';
import { BUYER_PAST } from './application/ports/buyer-past';
import { BUYER_PLANS } from './application/ports/buyer-plans';
import {
  CORRECTIONS_REPOSITORY,
  type CorrectionsRepository,
} from './application/ports/corrections.repository';
import { MEMBER_PEERS } from './application/ports/member-peers';
import { PROGRAM_POLICY } from './application/ports/loyalty-policy';
import { NOTICE_PERIOD } from './application/ports/notice-period';
import { SettingsModule } from '../settings';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { PROGRAM_PEERS } from './application/ports/program-peers';
import { PROGRAM_REPOSITORY } from './application/ports/program.repository';
import {
  REDEMPTION_REPOSITORY,
  type RedemptionRepository,
} from './application/ports/redemption.repository';
import { REWARD_MAKERS } from './application/ports/reward-makers';
import { SHOP_POINTS_GATE } from './application/ports/shop-points-gate';
import {
  SHOP_POINTS_REPOSITORY,
  type ShopPointsRepository,
} from './application/ports/shop-points.repository';
import type { ProgramDependencies } from './application/program-dependencies';
import type { RedeemDependencies } from './application/redemption-dependencies';
import { CancelProgramChange } from './application/use-cases/cancel-program-change.use-case';
import type { ChangeNoticeDependencies } from './application/change-notice-flow';
import { CheckChangePending } from './application/use-cases/check-change-pending.use-case';
import { EndUnusedPoints } from './application/use-cases/end-unused-points.use-case';
import { ListBuyersWithPoints } from './application/use-cases/list-buyers-with-points.use-case';
import { ReadChangeNotice } from './application/use-cases/read-change-notice.use-case';
import { ForgetPointsBuyer } from './application/use-cases/forget-points-buyer.use-case';
import { ListProgramVersions } from './application/use-cases/list-program-versions.use-case';
import { PreviewProgram } from './application/use-cases/preview-program.use-case';
import { PublishProgram } from './application/use-cases/publish-program.use-case';
import { RedeemPoints } from './application/use-cases/redeem-points.use-case';
import { RenameProgram } from './application/use-cases/rename-program.use-case';
import { SwitchRedemption } from './application/use-cases/switch-redemption.use-case';
import { ViewMyEarning } from './application/use-cases/view-my-earning.use-case';
import { ViewMyPoints } from './application/use-cases/view-my-points.use-case';
import { ViewMyRedemption } from './application/use-cases/view-my-redemption.use-case';
import { ViewProgram } from './application/use-cases/view-program.use-case';
import {
  LOYALTY_ENDING_FACADE,
  LOYALTY_INVITES_FACADE,
  LOYALTY_MEMBERS_FACADE,
  LOYALTY_NOTICE_FACADE,
  LOYALTY_PERMISSIONS,
  LOYALTY_PRIVACY_FACADE,
  LOYALTY_REPORT_FACADE,
  LOYALTY_STEP_UP_ACTIONS,
  type LoyaltyNoticeFacade,
  type LoyaltyPrivacyFacade,
} from './contracts';
import { LOYALTY_AUDIT_ACTIONS } from './domain/audit';
import { LOYALTY_EVENTS } from './domain/events';
import { loyaltyInfrastructure } from './infrastructure/loyalty-providers';
import { TaxModule } from '../tax';
import { loyaltyMembersProviders } from './infrastructure/loyalty-members-providers';
import { invitePointsProviders } from './infrastructure/invite-points-providers';
import { pointsEndProviders } from './infrastructure/points-end-providers';
import { pointsLimitProviders } from './infrastructure/points-limit-providers';
import { shopPointsProviders } from './infrastructure/shop-points-providers';
import { AdminPointsMembersController } from './presentation/admin-members.controller';
import { AdminProgramController } from './presentation/admin-program.controller';
import { endUnusedPointsJob } from './presentation/jobs/end-unused-points.job';
import { MyPointsController } from './presentation/my-points.controller';
import { AdminShopPointsController } from './presentation/admin-shop-points.controller';
import { PointsLimitsController } from './presentation/points-limits.controller';
import { SellerShopPointsController } from './presentation/seller-shop-points.controller';

const PROGRAM_PORTS: readonly [keyof ProgramDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['programs', PROGRAM_REPOSITORY],
  ['redemptions', REDEMPTION_REPOSITORY],
  ['activities', ACTIVITY_REPOSITORY],
  ['peers', PROGRAM_PEERS],
  ['policy', PROGRAM_POLICY],
  ['notice', NOTICE_PERIOD],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const NOTICE_PORTS: readonly [keyof ChangeNoticeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['programs', PROGRAM_REPOSITORY],
  ['points', POINTS_REPOSITORY],
  ['peers', PROGRAM_PEERS],
  ['policy', PROGRAM_POLICY],
  ['clock', CLOCK],
];

const REDEEM_PORTS: readonly [keyof RedeemDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['points', POINTS_REPOSITORY],
  ['activities', ACTIVITY_REPOSITORY],
  ['past', BUYER_PAST],
  ['redemptions', REDEMPTION_REPOSITORY],
  ['programs', PROGRAM_REPOSITORY],
  ['policy', PROGRAM_POLICY],
  ['makers', REWARD_MAKERS],
  ['plans', BUYER_PLANS],
  ['shopPoints', SHOP_POINTS_REPOSITORY],
  ['shopGate', SHOP_POINTS_GATE],
  ['outbox', OUTBOX_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/**
 * The points program (marketing plan section 10; ADR-0065): its ledger, which counts points and
 * nothing else, and its published rates and rewards. It imports no module but the lists kit, `settings`
 * (the days of notice) and `tax` (the adviser's topic, ADR-0073 decision 4), because the others it needs
 * answers from reach the ones that will ask it. `LoyaltyOrderEventsModule` gives the
 * points of a purchase; `LoyaltyProgramModule` binds what the admin side asks; here a buyer's points are
 * taken for a reward, which `LoyaltyRedemptionModule` makes.
 */
@Module({
  imports: [PersistenceModule, ListsModule, SettingsModule, TaxModule],
  controllers: [
    AdminProgramController,
    AdminPointsMembersController,
    MyPointsController,
    AdminShopPointsController,
    SellerShopPointsController,
    PointsLimitsController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('loyalty'),
    PersistenceModule.outboxWriterFor('loyalty'),
    registerEvents('loyalty', LOYALTY_EVENTS),
    registerAuditActions('loyalty', LOYALTY_AUDIT_ACTIONS),
    registerPermissions('loyalty', LOYALTY_PERMISSIONS),
    registerStepUpActions('loyalty', LOYALTY_STEP_UP_ACTIONS),
    ...loyaltyInfrastructure,
    ...loyaltyMembersProviders,
    ...pointsEndProviders,
    ...invitePointsProviders,
    ...shopPointsProviders,
    ...pointsLimitProviders,
    registerJobsFrom('loyalty', [EndUnusedPoints], (end: EndUnusedPoints) => [
      endUnusedPointsJob(end),
    ]),
    ...[
      ViewProgram,
      ListProgramVersions,
      PreviewProgram,
      PublishProgram,
      CancelProgramChange,
      RenameProgram,
      SwitchRedemption,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, ...PROGRAM_PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
        new type(
          gate,
          Object.fromEntries(
            PROGRAM_PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as ProgramDependencies,
        ),
    })),
    ...[ViewMyPoints, ViewMyEarning, RedeemPoints, ViewMyRedemption].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, ...REDEEM_PORTS.map(([, token]) => token)],
        useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
          new type(
            gate,
            Object.fromEntries(
              REDEEM_PORTS.map(([name], index) => [name, values[index]]),
            ) as unknown as RedeemDependencies,
          ),
      }),
    ),
    ...[ReadChangeNotice, CheckChangePending, ListBuyersWithPoints].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, ...NOTICE_PORTS.map(([, token]) => token)],
        useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
          new type(
            gate,
            Object.fromEntries(
              NOTICE_PORTS.map(([name], index) => [name, values[index]]),
            ) as unknown as ChangeNoticeDependencies,
          ),
      }),
    ),
    {
      provide: LOYALTY_NOTICE_FACADE,
      inject: [ReadChangeNotice, CheckChangePending, ListBuyersWithPoints],
      useFactory: (
        notice: ReadChangeNotice,
        pending: CheckChangePending,
        buyers: ListBuyersWithPoints,
      ): LoyaltyNoticeFacade => ({
        pendingNotice: (context) => notice.execute(context, {}),
        isPending: (context, version) => pending.execute(context, { version }),
        buyersWithPoints: (context, page) => buyers.execute(context, page),
      }),
    },
    {
      provide: ForgetPointsBuyer,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        POINTS_REPOSITORY,
        ACTIVITY_REPOSITORY,
        REDEMPTION_REPOSITORY,
        CORRECTIONS_REPOSITORY,
        SHOP_POINTS_REPOSITORY,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        activities: ActivityRepository,
        redemptions: RedemptionRepository,
        corrections: CorrectionsRepository,
        shopPoints: ShopPointsRepository,
        clock: Clock,
      ) =>
        new ForgetPointsBuyer(gate, {
          unitOfWork,
          points,
          activities,
          redemptions,
          corrections,
          shopPoints,
          clock,
        }),
    },
    {
      provide: LOYALTY_PRIVACY_FACADE,
      inject: [ForgetPointsBuyer],
      useFactory: (forget: ForgetPointsBuyer): LoyaltyPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
  ],
  exports: [
    ACTIVITY_REPOSITORY,
    BUYER_PAST,
    BUYER_PLANS,
    LOYALTY_ENDING_FACADE,
    LOYALTY_INVITES_FACADE,
    LOYALTY_MEMBERS_FACADE,
    LOYALTY_NOTICE_FACADE,
    LOYALTY_PRIVACY_FACADE,
    LOYALTY_REPORT_FACADE,
    MEMBER_PEERS,
    POINTS_REPOSITORY,
    PROGRAM_PEERS,
    PROGRAM_POLICY,
    REDEMPTION_REPOSITORY,
    REWARD_MAKERS,
    SHOP_POINTS_GATE,
    SHOP_POINTS_REPOSITORY,
  ],
})
export class LoyaltyModule {}
