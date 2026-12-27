import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { TaxModule } from '../tax';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  LIVE_ADMIN_CHECK,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import {
  createSystemChangeRegistrar,
  SYSTEM_REQUEST_RECORDER,
} from '../../platform/change-review/change-review';
import { SHEET_WRITER } from '../../platform/list-export';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { ListsModule, registerLists } from '../lists';
import { SellersModule } from '../sellers';
import { SYSTEM_ACTION_PROPOSER } from '../system-requests';
import type { CountingDependencies } from './application/counting/counting-dependencies';
import {
  MEMBER_MOVE_REVIEW_AREA,
  MEMBER_MOVE_SUBJECT_KIND,
} from './application/member-grants-flow';
import { MemberMoveApplier } from './application/member-move-applier';
import { MEMBERSHIPS_LISTS } from './application/member-list-definition';
import { MEMBER_ROW_KEYS, type MembersDependencies } from './application/members-dependencies';
import type { MembershipsDependencies } from './application/memberships-dependencies';
import { BUYER_DIRECTORY, STORE_SEARCH } from './application/ports/member-directory';
import { MEMBER_LIST_READER } from './application/ports/member-list.reader';
import { MEMBER_MOVES_REPOSITORY } from './application/ports/member-moves.repository';
import { MEMBERS_REPOSITORY } from './application/ports/members.repository';
import { COUNTED_ORDERS_REPOSITORY } from './application/ports/counted-orders.repository';
import { COUNTING_PEERS } from './application/ports/delivered-purchases';
import { MEMBERSHIPS_REPOSITORY } from './application/ports/memberships.repository';
import { MARKET_FACTS } from './application/ports/market-facts';
import { PLAN_SCHEDULES_REPOSITORY } from './application/ports/plan-schedules.repository';
import {
  MEMBERSHIPS_REVIEW_AREA,
  PLAN_PUBLISH_SUBJECT_KIND,
  PROGRAM_STATUS_SUBJECT_KIND,
} from './application/publishing/plan-review';
import {
  PlanPublishReverter,
  ProgramStatusReverter,
} from './application/publishing/plan-reverters';
import type { PublishingDependencies } from './application/publishing/publishing-dependencies';
import { PLAN_BUILDER_REPOSITORY } from './application/ports/plan-builder.repository';
import { PURCHASE_FACTS } from './application/ports/purchase-facts';
import { SELLER_DIRECTORY } from './application/ports/seller-directory';
import { ChangeSellerPlan } from './application/use-cases/change-seller-plan.use-case';
import { CountClubOrder } from './application/use-cases/count-club-order.use-case';
import { EndOverride } from './application/use-cases/end-override.use-case';
import { EvaluateBuyer } from './application/use-cases/evaluate-buyer.use-case';
import { CountBuyersOnPlans } from './application/use-cases/count-buyers-on-plans.use-case';
import { ExportMembers } from './application/use-cases/export-members.use-case';
import { GrantMember } from './application/use-cases/grant-member.use-case';
import { ListMemberMoves } from './application/use-cases/list-member-moves.use-case';
import { ListMembers } from './application/use-cases/list-members.use-case';
import { MoveMembers } from './application/use-cases/move-members.use-case';
import { PauseMember } from './application/use-cases/pause-member.use-case';
import { PreviewMemberMove } from './application/use-cases/preview-member-move.use-case';
import { UndoMemberMove } from './application/use-cases/undo-member-move.use-case';
import { ViewMember } from './application/use-cases/view-member.use-case';
import { MemberGrantProbe } from './application/use-cases/member-grant-probe.use-case';
import { PlanManageProbe } from './application/use-cases/plan-manage-probe.use-case';
import { GivePlanMonths } from './application/use-cases/give-plan-months.use-case';
import { ReadOwnPlanNames } from './application/use-cases/read-own-plan-names.use-case';
import { ReadOwnPlanMonths } from './application/use-cases/read-own-plan-months.use-case';
import { ForgetClubBuyer } from './application/use-cases/forget-club-buyer.use-case';
import { GrantOverride } from './application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from './application/use-cases/list-open-overrides.use-case';
import { ListProgramChoices } from './application/use-cases/list-program-choices.use-case';
import { MoveSellerPlans } from './application/use-cases/move-seller-plans.use-case';
import { ReadBuyerLevel } from './application/use-cases/read-buyer-level.use-case';
import { ReadMemberBenefits } from './application/use-cases/read-member-benefits.use-case';
import { ReadBuyerPlanNames } from './application/use-cases/read-buyer-plan-names.use-case';
import { ReadBuyerPlanAt } from './application/use-cases/read-buyer-plan-at.use-case';
import { ReadBuyerPlans } from './application/use-cases/read-buyer-plans.use-case';
import { ReadBuyersOnPlan } from './application/use-cases/read-buyers-on-plan.use-case';
import { ReadOwnBuyerLevel } from './application/use-cases/read-own-buyer-level.use-case';
import { ReadOwnEntitlements } from './application/use-cases/read-own-entitlements.use-case';
import { ReadOwnMemberBenefits } from './application/use-cases/read-own-member-benefits.use-case';
import { ReadPreviewProgram } from './application/use-cases/read-preview-program.use-case';
import { ReadPublicProgram } from './application/use-cases/read-public-program.use-case';
import { ReadSellerEntitlements } from './application/use-cases/read-seller-entitlements.use-case';
import { ReconcileClubOrders } from './application/use-cases/reconcile-club-orders.use-case';
import { ReviewMembers } from './application/use-cases/review-members.use-case';
import { SeedBuyerClub } from './application/use-cases/seed-buyer-club.use-case';
import { SeedSellerPlans } from './application/use-cases/seed-seller-plans.use-case';
import { CreatePlan } from './application/use-cases/create-plan.use-case';
import { CreateProgram } from './application/use-cases/create-program.use-case';
import { ListPrograms } from './application/use-cases/list-programs.use-case';
import { SavePlanDraft } from './application/use-cases/save-plan-draft.use-case';
import { CancelPlanSchedule } from './application/use-cases/cancel-plan-schedule.use-case';
import { ChangeProgramStatus } from './application/use-cases/change-program-status.use-case';
import { CheckPlanPublish } from './application/use-cases/check-plan-publish.use-case';
import { ComparePlanVersions } from './application/use-cases/compare-plan-versions.use-case';
import { EstimatePlan } from './application/use-cases/estimate-plan.use-case';
import { ListPlanVersions } from './application/use-cases/list-plan-versions.use-case';
import { PublishPlan } from './application/use-cases/publish-plan.use-case';
import { RestorePlanVersion } from './application/use-cases/restore-plan-version.use-case';
import { RunPlanSchedules } from './application/use-cases/run-plan-schedules.use-case';
import { ViewPlanLibrary } from './application/use-cases/view-plan-library.use-case';
import { ViewProgram } from './application/use-cases/view-program.use-case';
import { ViewOwnClub } from './application/use-cases/view-own-club.use-case';
import { ViewPlans } from './application/use-cases/view-plans.use-case';
import { ViewSellerMembership } from './application/use-cases/view-seller-membership.use-case';
import {
  MEMBERSHIPS_PRIVACY_FACADE,
  type MembershipsPrivacyFacade,
} from './contracts/memberships-privacy.facade';
import {
  MEMBERSHIPS_REWARDS_FACADE,
  type MembershipsRewardsFacade,
} from './contracts/memberships-rewards.facade';
import { NOTICE_PERIOD } from './application/ports/notice-period';
import { SettingsModule } from '../settings';
import { MEMBERSHIPS_FACADE } from './contracts/memberships.facade';
import {
  MEMBERSHIPS_MEMBER_GRANT,
  MEMBERSHIPS_MEMBER_VIEW,
  MEMBERSHIPS_PERMISSIONS,
} from './contracts/permissions';
import { MEMBERSHIPS_STEP_UP_ACTIONS } from './contracts/step-up';
import { MEMBERSHIPS_AUDIT_ACTIONS } from './domain/audit';
import { membershipsProviders } from './infrastructure/memberships-providers';
import { runPlanSchedulesJob } from './presentation/jobs/run-plan-schedules.job';
import { reviewMembersJob } from './presentation/jobs/review-members.job';
import { seedBuyerClubJob } from './presentation/jobs/seed-buyer-club.job';
import { seedSellerPlansJob } from './presentation/jobs/seed-seller-plans.job';
import { AdminMembershipsController } from './presentation/memberships.controller';
import { AdminMembersController } from './presentation/members.controller';
import { AdminPlanBuilderController } from './presentation/plan-builder.controller';
import { AdminPlanPublishingController } from './presentation/plan-publishing.controller';
import { MembershipsFacadeImplementation } from './presentation/memberships.facade';
import { MembershipsRewardsFacadeImplementation } from './presentation/memberships-rewards.facade';
import { CustomerMembershipsController } from './presentation/own-club.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: MembershipsDependencies) => U;

const PORTS: readonly [keyof MembershipsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['memberships', MEMBERSHIPS_REPOSITORY],
  ['planBuilder', PLAN_BUILDER_REPOSITORY],
  ['members', MEMBERS_REPOSITORY],
  ['purchases', PURCHASE_FACTS],
  ['marketFacts', MARKET_FACTS],
  ['sellers', SELLER_DIRECTORY],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['liveAdmin', LIVE_ADMIN_CHECK],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const portsOf = (values: readonly unknown[]): MembershipsDependencies =>
  Object.fromEntries(
    PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as MembershipsDependencies;

/** The order counting use cases (`application/counting`): the shared ports and the counting's own. */
function countingUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: CountingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      COUNTED_ORDERS_REPOSITORY,
      COUNTING_PEERS,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      counted: CountingDependencies['counted'],
      peers: CountingDependencies['peers'],
      ...values: unknown[]
    ) => new type(gate, { ...portsOf(values), counted, peers }),
  };
}

/** The module's own registrar for System requests (never exported). */
const MEMBERSHIPS_SYSTEM_CHANGES = createSystemChangeRegistrar('memberships');
const MEMBER_MOVE_APPLIER = Symbol('MEMBERSHIPS_APPLIER:member-move');

const MEMBER_PORTS: readonly [keyof MembersDependencies, InjectionToken][] = [
  ['list', MEMBER_LIST_READER],
  ['moves', MEMBER_MOVES_REPOSITORY],
  ['buyers', BUYER_DIRECTORY],
  ['storeSearch', STORE_SEARCH],
  ['proposer', SYSTEM_ACTION_PROPOSER],
  ['sheetWriter', SHEET_WRITER],
];
const MEMBER_TOKENS = [
  MemberGrantProbe,
  PlanManageProbe,
  ...MEMBER_PORTS.map(([, token]) => token),
  ...PORTS.map(([, token]) => token),
];
const memberPortsOf = (values: readonly unknown[]): MembersDependencies => {
  const [grant, manage, ...ports] = values;
  const [grantKey, manageKey] = MEMBER_ROW_KEYS;
  return {
    ...portsOf(ports.slice(MEMBER_PORTS.length)),
    ...Object.fromEntries(MEMBER_PORTS.map(([name], index) => [name, ports[index]])),
    probes: { [grantKey]: grant, [manageKey]: manage },
  } as unknown as MembersDependencies;
};

/** The use cases of the Members list: the shared ports and the list's own. */
function memberUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: MembersDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MEMBER_TOKENS],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, memberPortsOf(values)),
  };
}

const PUBLISHING_PORTS: readonly InjectionToken[] = [
  PLAN_SCHEDULES_REPOSITORY,
  NOTICE_PERIOD,
  SYSTEM_REQUEST_RECORDER,
  ...PORTS.map(([, token]) => token),
];

const publishingPortsOf = ([
  schedules,
  notice,
  review,
  ...values
]: readonly unknown[]): PublishingDependencies => ({
  ...portsOf(values),
  schedules: schedules as PublishingDependencies['schedules'],
  notice: notice as PublishingDependencies['notice'],
  review: review as PublishingDependencies['review'],
});

/** The publishing use cases (`application/publishing`): the shared ports and publishing's own. */
function publishingUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: PublishingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PUBLISHING_PORTS],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, publishingPortsOf(values)),
  };
}

const PLAN_PUBLISH_REVERTER = Symbol('memberships.PLAN_PUBLISH_REVERTER');
const PROGRAM_STATUS_REVERTER = Symbol('memberships.PROGRAM_STATUS_REVERTER');

/** Every memberships use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, portsOf(values)),
  };
}

/**
 * Memberships: M1 without payments (seller assistant build phase M) and the plan builder's store
 * (ADR-0063). Programs, plans and their versions are data; what a plan gives is its live version. The
 * three seller plans of M1 are moved to it per Market by a worker job, and today's admin page writes
 * both sets of tables. Who is on a plan, and why, is decided by the evaluator over the member's ways
 * in (`domain/evaluation`); the buyer club is seeded as drafts and off. The plan an admin put a seller on and the admin overrides are rows, each
 * change audited. Other modules ask {@link MEMBERSHIPS_FACADE} "what is this seller entitled to";
 * the answer fails closed. The store's pages read the public parts of a program there too (build PR
 * 1.4). memberships imports sellers only (store names), and the shared kits lists and
 * system-requests, which import no module of the business. It publishes no events
 * yet: nothing consumes a plan change in M1. Stripe billing, prices and commission by plan are M3.
 */
@Module({
  imports: [SellersModule, SettingsModule, ListsModule, TaxModule],
  controllers: [
    AdminMembershipsController,
    AdminPlanBuilderController,
    CustomerMembershipsController,
    AdminPlanPublishingController,
    AdminMembersController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('memberships'),
    registerAuditActions('memberships', MEMBERSHIPS_AUDIT_ACTIONS),
    registerPermissions('memberships', MEMBERSHIPS_PERMISSIONS),
    registerStepUpActions('memberships', MEMBERSHIPS_STEP_UP_ACTIONS),
    ...membershipsProviders,
    ...[
      ViewPlans,
      ViewSellerMembership,
      ChangeSellerPlan,
      ListOpenOverrides,
      GrantOverride,
      EndOverride,
      ReadOwnEntitlements,
      ReadSellerEntitlements,
      ReadPublicProgram,
      ReadPreviewProgram,
      ListProgramChoices,
      SeedSellerPlans,
      MoveSellerPlans,
      SeedBuyerClub,
      EvaluateBuyer,
      ReviewMembers,
      ReadOwnBuyerLevel,
      ReadBuyerLevel,
      ReadBuyerPlanAt,
      ReadBuyerPlanNames,
      ReadOwnMemberBenefits,
      ReadMemberBenefits,
      ViewOwnClub,
      ReadOwnPlanMonths,
      ReadOwnPlanNames,
      CreatePlan,
      CreateProgram,
      ListPrograms,
      SavePlanDraft,
      ViewPlanLibrary,
      ViewProgram,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    publishingUseCaseProvider(CancelPlanSchedule),
    publishingUseCaseProvider(ChangeProgramStatus),
    publishingUseCaseProvider(CheckPlanPublish),
    publishingUseCaseProvider(ComparePlanVersions),
    publishingUseCaseProvider(EstimatePlan),
    publishingUseCaseProvider(ListPlanVersions),
    publishingUseCaseProvider(PublishPlan),
    publishingUseCaseProvider(RestorePlanVersion),
    publishingUseCaseProvider(RunPlanSchedules),
    {
      provide: PLAN_PUBLISH_REVERTER,
      inject: [...PUBLISHING_PORTS],
      useFactory: (...values: unknown[]) => new PlanPublishReverter(publishingPortsOf(values)),
    },
    {
      provide: PROGRAM_STATUS_REVERTER,
      inject: [...PUBLISHING_PORTS],
      useFactory: (...values: unknown[]) => new ProgramStatusReverter(publishingPortsOf(values)),
    },
    MEMBERSHIPS_SYSTEM_CHANGES.reverter(
      PLAN_PUBLISH_SUBJECT_KIND,
      MEMBERSHIPS_REVIEW_AREA,
      PLAN_PUBLISH_REVERTER,
    ),
    MEMBERSHIPS_SYSTEM_CHANGES.reverter(
      PROGRAM_STATUS_SUBJECT_KIND,
      MEMBERSHIPS_REVIEW_AREA,
      PROGRAM_STATUS_REVERTER,
    ),
    registerJobsFrom(
      'memberships',
      [SeedSellerPlans, MoveSellerPlans, SeedBuyerClub, ReviewMembers, RunPlanSchedules],
      (
        seed: SeedSellerPlans,
        move: MoveSellerPlans,
        club: SeedBuyerClub,
        review: ReviewMembers,
        schedules: RunPlanSchedules,
      ) => [
        seedSellerPlansJob(seed, move),
        seedBuyerClubJob(club),
        reviewMembersJob(review),
        runPlanSchedulesJob(schedules),
      ],
    ),
    {
      provide: MEMBERSHIPS_FACADE,
      inject: [
        ReadOwnEntitlements,
        ReadSellerEntitlements,
        ReadOwnBuyerLevel,
        ReadBuyerLevel,
        ReadOwnMemberBenefits,
        ReadMemberBenefits,
        ReadPublicProgram,
        ReadPreviewProgram,
        ListProgramChoices,
        ReadBuyerPlans,
        ReadBuyersOnPlan,
        CountBuyersOnPlans,
        ReadBuyerPlanAt,
        ReadBuyerPlanNames,
      ],
      useFactory: (
        own: ReadOwnEntitlements,
        ofSeller: ReadSellerEntitlements,
        ownLevel: ReadOwnBuyerLevel,
        levelOf: ReadBuyerLevel,
        ownBenefits: ReadOwnMemberBenefits,
        benefitsOf: ReadMemberBenefits,
        program: ReadPublicProgram,
        preview: ReadPreviewProgram,
        choices: ListProgramChoices,
        buyerPlans: ReadBuyerPlans,
        buyersOnPlan: ReadBuyersOnPlan,
        buyerCounts: CountBuyersOnPlans,
        planAt: ReadBuyerPlanAt,
        planNames: ReadBuyerPlanNames,
      ) =>
        new MembershipsFacadeImplementation({
          own,
          ofSeller,
          ownLevel,
          levelOf,
          ownBenefits,
          benefitsOf,
          program,
          preview,
          choices,
          buyerPlans,
          buyersOnPlan,
          buyerCounts,
          planAt,
          planNames,
        }),
    },
    ...[MemberGrantProbe, PlanManageProbe].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new type(gate),
    })),
    ...[
      ListMembers,
      ExportMembers,
      ViewMember,
      GrantMember,
      PreviewMemberMove,
      MoveMembers,
      UndoMemberMove,
      ListMemberMoves,
      PauseMember,
      ReadBuyerPlans,
      ReadBuyersOnPlan,
      CountBuyersOnPlans,
    ].map((type) =>
      memberUseCaseProvider(type as new (gate: UseCaseGate, deps: MembersDependencies) => unknown),
    ),
    registerLists('memberships', MEMBERSHIPS_LISTS),
    // A move over an admin's daily limit waits for a second admin (System requests).
    {
      provide: MEMBER_MOVE_APPLIER,
      inject: MEMBER_TOKENS,
      useFactory: (...values: unknown[]) => new MemberMoveApplier(memberPortsOf(values)),
    },
    MEMBERSHIPS_SYSTEM_CHANGES.applier(
      MEMBER_MOVE_SUBJECT_KIND,
      MEMBER_MOVE_REVIEW_AREA,
      [MEMBERSHIPS_MEMBER_VIEW.key, MEMBERSHIPS_MEMBER_GRANT.key],
      MEMBER_MOVE_APPLIER,
    ),
    // The buyer club's order counting: runs whether or not the club is on.
    countingUseCaseProvider(CountClubOrder),
    countingUseCaseProvider(ReconcileClubOrders),
    countingUseCaseProvider(ForgetClubBuyer),
    // Months of a plan taken with points: they need the check of the account too.
    countingUseCaseProvider(GivePlanMonths),
    {
      provide: MEMBERSHIPS_REWARDS_FACADE,
      inject: [ReadOwnPlanMonths, GivePlanMonths, ReadOwnPlanNames],
      useFactory: (
        offered: ReadOwnPlanMonths,
        give: GivePlanMonths,
        names: ReadOwnPlanNames,
      ): MembershipsRewardsFacade =>
        new MembershipsRewardsFacadeImplementation(offered, give, names),
    },
    {
      provide: MEMBERSHIPS_PRIVACY_FACADE,
      inject: [ForgetClubBuyer],
      useFactory: (forget: ForgetClubBuyer): MembershipsPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
  ],
  // The peers, the buyers' names and the two counting use cases only for `MembershipsOrderEventsModule`.
  exports: [
    MEMBERSHIPS_FACADE,
    MEMBERSHIPS_PRIVACY_FACADE,
    MEMBERSHIPS_REWARDS_FACADE,
    COUNTING_PEERS,
    BUYER_DIRECTORY,
    CountClubOrder,
    ReconcileClubOrders,
  ],
})
export class MembershipsModule {}
