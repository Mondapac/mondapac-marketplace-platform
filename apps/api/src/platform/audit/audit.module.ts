import { Global, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { ID_GENERATOR } from '../ids/ids.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { registerJobsFrom } from '../scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { AuditActionCatalogue } from './audit-action-catalogue';
import { AUDIT_CHAIN_STORE, type AuditChainStore } from './audit-chain-store';
import { AuditCheckRecorder } from './audit-check-recorder';
import { AuditCheckRunner } from './audit-check-runner';
import { AUDIT_CHECK_STORE, type AuditCheckStore } from './audit-check-store';
import { AUDIT_FINDING_EVENTS, type AuditFindingEvents } from './audit-finding-events';
import { auditCheckRequestJob, auditSealJob, auditVerifyJob } from './audit-jobs';
import { AuditSealer } from './audit-sealer';
import { AuditTargetNames } from './audit-target-names';
import { AuditVerifier } from './audit-verifier';
import {
  ANCHOR_SINK,
  ANCHOR_SOURCE,
  LogAnchorSink,
  type AnchorSink,
  type AnchorSource,
} from './anchor-sink';

/**
 * The audit (docs/design/domain/platform-audit.md 2): the action catalogue every module and
 * platform component registers with; the sealer and the verifier with their jobs
 * `platform.audit-seal`, `platform.audit-verify` and `platform.audit-check-request`, and the results
 * they keep (the worker runs them; both roles build
 * them); the Phase 2 log anchor. The writer is implemented by the persistence module
 * (`platform/persistence/audit/`) and bound per module with `PersistenceModule.auditWriterFor`;
 * there is no injectable writer factory. The chain store is bound here only and not exported,
 * so no module reads the chain tables.
 */
@Global()
@Module({
  providers: [
    AuditActionCatalogue,
    AuditTargetNames,
    PersistenceModule.auditChainStore(),
    PersistenceModule.auditCheckStore(),
    PersistenceModule.auditFindingEvents(),
    {
      provide: AuditCheckRecorder,
      inject: [UNIT_OF_WORK, AUDIT_CHECK_STORE, AUDIT_FINDING_EVENTS, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditCheckStore,
        events: AuditFindingEvents,
        clock: Clock,
      ) => new AuditCheckRecorder(unitOfWork, store, events, clock),
    },
    { provide: ANCHOR_SINK, useFactory: (): AnchorSink => new LogAnchorSink() },
    {
      provide: AuditSealer,
      inject: [UNIT_OF_WORK, AUDIT_CHAIN_STORE, ANCHOR_SINK, CLOCK, AuditCheckRecorder],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditChainStore,
        anchors: AnchorSink,
        clock: Clock,
        findings: AuditCheckRecorder,
      ) => new AuditSealer(unitOfWork, store, anchors, clock, findings),
    },
    {
      provide: AuditVerifier,
      inject: [UNIT_OF_WORK, AUDIT_CHAIN_STORE, CLOCK, { token: ANCHOR_SOURCE, optional: true }],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditChainStore,
        clock: Clock,
        source: AnchorSource | undefined,
      ) => new AuditVerifier(unitOfWork, store, clock, source ?? null),
    },
    {
      provide: AuditCheckRunner,
      inject: [
        UNIT_OF_WORK,
        AUDIT_CHECK_STORE,
        AuditCheckRecorder,
        AUDIT_FINDING_EVENTS,
        AuditVerifier,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditCheckStore,
        recorder: AuditCheckRecorder,
        events: AuditFindingEvents,
        verifier: AuditVerifier,
        ids: IdGenerator,
        clock: Clock,
      ) => new AuditCheckRunner(unitOfWork, store, recorder, events, verifier, ids, clock),
    },
    registerJobsFrom(
      'platform',
      [AuditSealer, AuditCheckRunner],
      (sealer: AuditSealer, runner: AuditCheckRunner) => [
        auditSealJob(sealer),
        auditVerifyJob(runner),
        auditCheckRequestJob(runner),
      ],
    ),
  ],
  exports: [AuditActionCatalogue, AuditTargetNames],
})
export class AuditModule {}
