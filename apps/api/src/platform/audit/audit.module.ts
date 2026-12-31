import { Global, Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { registerJobsFrom } from '../scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { AuditActionCatalogue } from './audit-action-catalogue';
import { AUDIT_CHAIN_STORE, type AuditChainStore } from './audit-chain-store';
import { auditSealJob, auditVerifyJob } from './audit-jobs';
import { AuditSealer } from './audit-sealer';
import { AuditTargetNames } from './audit-target-names';
import { AuditVerifier } from './audit-verifier';
import { ANCHOR_SINK, ANCHOR_SOURCE, type AnchorSink, type AnchorSource } from './anchor-sink';
import { AuditAnchors } from './audit-anchors';

/**
 * The audit (docs/design/domain/platform-audit.md 2): the action catalogue every module and
 * platform component registers with; the sealer and the verifier with their jobs
 * `platform.audit-seal` and `platform.audit-verify` (the worker runs them; both roles build
 * them); the outside copy of the chain, or the log anchor while none is set up. The writer is implemented by the persistence module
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
      inject: [UNIT_OF_WORK, AUDIT_CHAIN_STORE, ANCHOR_SINK, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AuditChainStore,
        anchors: AnchorSink,
        clock: Clock,
      ) => new AuditSealer(unitOfWork, store, anchors, clock),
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
    registerJobsFrom(
      'platform',
      [AuditSealer, AuditVerifier, CLOCK, ANCHOR_SINK],
      (sealer: AuditSealer, verifier: AuditVerifier, clock: Clock, anchors: AnchorSink) => [
        auditSealJob(sealer),
        auditVerifyJob(verifier, clock, anchors),
      ],
    ),
  ],
  exports: [AuditActionCatalogue, AuditTargetNames],
})
export class AuditModule {}
