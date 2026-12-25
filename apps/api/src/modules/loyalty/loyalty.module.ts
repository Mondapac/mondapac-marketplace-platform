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
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { PROGRAM_POLICY } from './application/ports/loyalty-policy';
import { POINTS_REPOSITORY, type PointsRepository } from './application/ports/points.repository';
import { PROGRAM_PEERS } from './application/ports/program-peers';
import { PROGRAM_REPOSITORY } from './application/ports/program.repository';
import type { ProgramDependencies } from './application/program-dependencies';
import { CancelProgramChange } from './application/use-cases/cancel-program-change.use-case';
import { ForgetPointsBuyer } from './application/use-cases/forget-points-buyer.use-case';
import { ListProgramVersions } from './application/use-cases/list-program-versions.use-case';
import { PreviewProgram } from './application/use-cases/preview-program.use-case';
import { PublishProgram } from './application/use-cases/publish-program.use-case';
import { RenameProgram } from './application/use-cases/rename-program.use-case';
import { ViewProgram } from './application/use-cases/view-program.use-case';
import {
  LOYALTY_PERMISSIONS,
  LOYALTY_PRIVACY_FACADE,
  LOYALTY_STEP_UP_ACTIONS,
  type LoyaltyPrivacyFacade,
} from './contracts';
import { LOYALTY_AUDIT_ACTIONS } from './domain/audit';
import { loyaltyInfrastructure } from './infrastructure/loyalty-providers';
import { AdminProgramController } from './presentation/admin-program.controller';

const PROGRAM_PORTS: readonly [keyof ProgramDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['programs', PROGRAM_REPOSITORY],
  ['peers', PROGRAM_PEERS],
  ['policy', PROGRAM_POLICY],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/**
 * The points program (marketing plan section 10; ADR-0065): its ledger, which counts points and
 * nothing else, and its published rates and rewards. A leaf: it imports no other module, because the
 * modules it needs answers from reach the ones that will ask it. `LoyaltyOrderEventsModule` gives the
 * points of a purchase; `LoyaltyProgramModule` binds what the admin side asks.
 */
@Module({
  imports: [PersistenceModule],
  controllers: [AdminProgramController],
  providers: [
    PersistenceModule.auditWriterFor('loyalty'),
    registerAuditActions('loyalty', LOYALTY_AUDIT_ACTIONS),
    registerPermissions('loyalty', LOYALTY_PERMISSIONS),
    registerStepUpActions('loyalty', LOYALTY_STEP_UP_ACTIONS),
    ...loyaltyInfrastructure,
    ...[
      ViewProgram,
      ListProgramVersions,
      PreviewProgram,
      PublishProgram,
      CancelProgramChange,
      RenameProgram,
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
    {
      provide: ForgetPointsBuyer,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, POINTS_REPOSITORY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        points: PointsRepository,
        clock: Clock,
      ) => new ForgetPointsBuyer(gate, { unitOfWork, points, clock }),
    },
    {
      provide: LOYALTY_PRIVACY_FACADE,
      inject: [ForgetPointsBuyer],
      useFactory: (forget: ForgetPointsBuyer): LoyaltyPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
  ],
  exports: [LOYALTY_PRIVACY_FACADE, POINTS_REPOSITORY, PROGRAM_PEERS],
})
export class LoyaltyModule {}
