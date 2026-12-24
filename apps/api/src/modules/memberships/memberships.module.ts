import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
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
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { SellersModule } from '../sellers';
import type { CountingDependencies } from './application/counting/counting-dependencies';
import type { MembershipsDependencies } from './application/memberships-dependencies';
import { COUNTED_ORDERS_REPOSITORY } from './application/ports/counted-orders.repository';
import { COUNTING_PEERS } from './application/ports/delivered-purchases';
import { MEMBERSHIPS_REPOSITORY } from './application/ports/memberships.repository';
import { MARKET_FACTS } from './application/ports/market-facts';
import { PLAN_BUILDER_REPOSITORY } from './application/ports/plan-builder.repository';
import { SELLER_DIRECTORY } from './application/ports/seller-directory';
import { ChangePlanEntitlement } from './application/use-cases/change-plan-entitlement.use-case';
import { ChangeSellerPlan } from './application/use-cases/change-seller-plan.use-case';
import { CountClubOrder } from './application/use-cases/count-club-order.use-case';
import { EndOverride } from './application/use-cases/end-override.use-case';
import { ForgetClubBuyer } from './application/use-cases/forget-club-buyer.use-case';
import { GrantOverride } from './application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from './application/use-cases/list-open-overrides.use-case';
import { ListProgramChoices } from './application/use-cases/list-program-choices.use-case';
import { ReadOwnEntitlements } from './application/use-cases/read-own-entitlements.use-case';
import { ReadPreviewProgram } from './application/use-cases/read-preview-program.use-case';
import { ReadPublicProgram } from './application/use-cases/read-public-program.use-case';
import { ReadSellerEntitlements } from './application/use-cases/read-seller-entitlements.use-case';
import { ReconcileClubOrders } from './application/use-cases/reconcile-club-orders.use-case';
import { SeedSellerPlans } from './application/use-cases/seed-seller-plans.use-case';
import { CreatePlan } from './application/use-cases/create-plan.use-case';
import { CreateProgram } from './application/use-cases/create-program.use-case';
import { ListPrograms } from './application/use-cases/list-programs.use-case';
import { SavePlanDraft } from './application/use-cases/save-plan-draft.use-case';
import { ViewPlanLibrary } from './application/use-cases/view-plan-library.use-case';
import { ViewProgram } from './application/use-cases/view-program.use-case';
import { ViewPlans } from './application/use-cases/view-plans.use-case';
import { ViewSellerMembership } from './application/use-cases/view-seller-membership.use-case';
import {
  MEMBERSHIPS_PRIVACY_FACADE,
  type MembershipsPrivacyFacade,
} from './contracts/memberships-privacy.facade';
import { MEMBERSHIPS_FACADE } from './contracts/memberships.facade';
import { MEMBERSHIPS_PERMISSIONS } from './contracts/permissions';
import { MEMBERSHIPS_STEP_UP_ACTIONS } from './contracts/step-up';
import { MEMBERSHIPS_AUDIT_ACTIONS } from './domain/audit';
import { membershipsProviders } from './infrastructure/memberships-providers';
import { seedSellerPlansJob } from './presentation/jobs/seed-seller-plans.job';
import { AdminMembershipsController } from './presentation/memberships.controller';
import { AdminPlanBuilderController } from './presentation/plan-builder.controller';
import { MembershipsFacadeImplementation } from './presentation/memberships.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: MembershipsDependencies) => U;

const PORTS: readonly [keyof MembershipsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['memberships', MEMBERSHIPS_REPOSITORY],
  ['planBuilder', PLAN_BUILDER_REPOSITORY],
  ['marketFacts', MARKET_FACTS],
  ['sellers', SELLER_DIRECTORY],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['liveAdmin', LIVE_ADMIN_CHECK],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The order counting use cases (`application/counting`), each on the same ports. */
function countingUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: CountingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, COUNTED_ORDERS_REPOSITORY, COUNTING_PEERS, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: CountingDependencies['unitOfWork'],
      counted: CountingDependencies['counted'],
      peers: CountingDependencies['peers'],
      clock: CountingDependencies['clock'],
    ) => new type(gate, { unitOfWork, counted, peers, clock }),
  };
}

/** Every memberships use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MembershipsDependencies,
      ),
  };
}

/**
 * Memberships: M1 without payments (seller assistant build phase M) and the plan builder's store
 * (ADR-0063). Programs, plans and their versions are data; what a plan gives is its live version. The
 * three seller plans of M1 are moved to it per Market by a worker job, and today's admin page writes
 * both sets of tables. The plan an admin put a seller on and the admin overrides are rows, each
 * change audited. Other modules ask {@link MEMBERSHIPS_FACADE} "what is this seller entitled to";
 * the answer fails closed. The store's pages read the public parts of a program there too (build PR
 * 1.4). memberships imports sellers only (store names). It publishes no events
 * yet: nothing consumes a plan change in M1. Stripe billing, prices and commission by plan are M3.
 */
@Module({
  imports: [SellersModule],
  controllers: [AdminMembershipsController, AdminPlanBuilderController],
  providers: [
    PersistenceModule.auditWriterFor('memberships'),
    registerAuditActions('memberships', MEMBERSHIPS_AUDIT_ACTIONS),
    registerPermissions('memberships', MEMBERSHIPS_PERMISSIONS),
    registerStepUpActions('memberships', MEMBERSHIPS_STEP_UP_ACTIONS),
    ...membershipsProviders,
    ...[
      ViewPlans,
      ChangePlanEntitlement,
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
      CreatePlan,
      CreateProgram,
      ListPrograms,
      SavePlanDraft,
      ViewPlanLibrary,
      ViewProgram,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    registerJobsFrom('memberships', [SeedSellerPlans], (seed: SeedSellerPlans) => [
      seedSellerPlansJob(seed),
    ]),
    {
      provide: MEMBERSHIPS_FACADE,
      inject: [
        ReadOwnEntitlements,
        ReadSellerEntitlements,
        ReadPublicProgram,
        ReadPreviewProgram,
        ListProgramChoices,
      ],
      useFactory: (...useCases: ConstructorParameters<typeof MembershipsFacadeImplementation>) =>
        new MembershipsFacadeImplementation(...useCases),
    },
    // The buyer club's order counting: runs whether or not the club is on.
    countingUseCaseProvider(CountClubOrder),
    countingUseCaseProvider(ReconcileClubOrders),
    countingUseCaseProvider(ForgetClubBuyer),
    {
      provide: MEMBERSHIPS_PRIVACY_FACADE,
      inject: [ForgetClubBuyer],
      useFactory: (forget: ForgetClubBuyer): MembershipsPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
  ],
  // The peers and the two counting use cases only for `MembershipsOrderEventsModule`.
  exports: [
    MEMBERSHIPS_FACADE,
    MEMBERSHIPS_PRIVACY_FACADE,
    COUNTING_PEERS,
    CountClubOrder,
    ReconcileClubOrders,
  ],
})
export class MembershipsModule {}
