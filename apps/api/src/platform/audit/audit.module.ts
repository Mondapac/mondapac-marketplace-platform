import { Global, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { ID_GENERATOR } from '../ids/ids.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { registerJobsFrom } from '../scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { AuditActionCatalogue, registerAuditActions } from './audit-action-catalogue';
import { AUDIT_CHAIN_STORE, type AuditChainStore } from './audit-chain-store';
import { AuditEpochOpenedAudit } from './audit-epoch-action';
import { AuditRecovery } from './audit-recovery';
import { AUDIT_WRITER, type AuditWriter } from './audit-writer';
import { AuditCheckRecorder } from './audit-check-recorder';
import { AuditCheckRunner } from './audit-check-runner';
import { AUDIT_CHECK_STORE, type AuditCheckStore } from './audit-check-store';
import { AUDIT_FINDING_EVENTS, type AuditFindingEvents } from './audit-finding-events';
import { auditCheckRequestJob, auditSealJob, auditVerifyJob } from './audit-jobs';
import { AuditSealer } from './audit-sealer';
import { AuditTargetNames } from './audit-target-names';
import { AuditVerifier } from './audit-verifier';
import { ANCHOR_SINK, ANCHOR_SOURCE, type AnchorSink, type AnchorSource } from './anchor-sink';
import { AuditAnchors } from './audit-anchors';

/**
 * The audit (docs/design/domain/platform-audit.md 2): the action catalogue every module and
 * platform component registers with; the sealer and the verifier with their jobs
 * `platform.audit-seal`, `platform.audit-verify` and `platform.audit-check-request`, and the results
 * they keep (the worker runs them; both roles build them); the outside copy of the chain, or the log
 * anchor while none is set up. The writer is implemented by the persistence module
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
    PersistenceModule.auditWriterFor('platform.audit'),
    registerAuditActions('platform.audit', [AuditEpochOpenedAudit]),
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
    {
      provide: AuditAnchors,
      inject: [APP_CONFIG, CLOCK],
      useFactory: (config: AppConfig, clock: Clock) => new AuditAnchors(config, clock),
    },
    {
      provide: ANCHOR_SINK,
      inject: [AuditAnchors],
      useFactory: (anchors: AuditAnchors): AnchorSink => anchors.sink,
    },
    {
      provide: ANCHOR_SOURCE,
      inject: [AuditAnchors],
      useFactory: (anchors: AuditAnchors): AnchorSource | null => anchors.source,
    },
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
      inject: [UNIT_OF_WORK, AUDIT_CHAIN_STORE, CLOCK, ANCHOR_SOURCE],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditChainStore,
        clock: Clock,
        source: AnchorSource | null,
      ) => new AuditVerifier(unitOfWork, store, clock, source),
    },
    {
      provide: AuditCheckRunner,
      inject: [
        UNIT_OF_WORK,
        AUDIT_CHECK_STORE,
        AuditCheckRecorder,
        AUDIT_FINDING_EVENTS,
        AuditVerifier,
        ANCHOR_SINK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditCheckStore,
        recorder: AuditCheckRecorder,
        events: AuditFindingEvents,
        verifier: AuditVerifier,
        anchors: AnchorSink,
        ids: IdGenerator,
        clock: Clock,
      ) => new AuditCheckRunner(unitOfWork, store, recorder, events, verifier, anchors, ids, clock),
    },
    // For the operator commands only: not exported, so no module can open an epoch.
    {
      provide: AuditRecovery,
      inject: [
        UNIT_OF_WORK,
        AUDIT_CHAIN_STORE,
        AuditVerifier,
        ANCHOR_SINK,
        ANCHOR_SOURCE,
        AUDIT_WRITER,
        AUDIT_FINDING_EVENTS,
        CLOCK,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditChainStore,
        verifier: AuditVerifier,
        sink: AnchorSink,
        source: AnchorSource | null,
        writer: AuditWriter,
        events: AuditFindingEvents,
        clock: Clock,
      ) => new AuditRecovery(unitOfWork, store, verifier, sink, source, writer, events, clock),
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
