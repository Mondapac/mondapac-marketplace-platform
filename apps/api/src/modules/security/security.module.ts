import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CountOpenSecurityAlerts } from './application/use-cases/count-open-security-alerts.use-case';
import {
  SECURITY_WORK_QUEUE_COUNT_READER,
  type SecurityWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { SecurityWorkQueueFacadeImplementation } from './presentation/security-work-queue.facade';
import { SECURITY_WORK_QUEUE_FACADE } from './contracts/security-work-queue.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  AuditActionCatalogue,
  registerAuditActions,
} from '../../platform/audit/audit-action-catalogue';
import { AUDIT_CHECKS } from '../../platform/audit/audit-checks';
import { AUDIT_LOG_WORDS } from '../../platform/audit/audit-action-words';
import { AUDIT_LOG_READER } from '../../platform/audit/audit-log-reader';
import { AuditTargetNames } from '../../platform/audit/audit-target-names';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  AUTHORISATION_CHECK,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { SECURITY_EVENT_FEED } from '../../platform/security-events/security-event-feed';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { ListsModule, registerLists } from '../lists';
import {
  AUDIT_ACTION_TEXTS,
  AuditLogDirectory,
  type AuditActionTexts,
} from './application/audit-log-directory';
import type { AuditCheckListDependencies } from './application/audit-check-list-flow';
import {
  AUDIT_LOG_FILE_WORDS,
  type AuditLogExportDependencies,
  type AuditLogWords,
} from './application/audit-log-export-flow';
import { ADMIN_NAMES } from './application/ports/admin-names';
import { AUDIT_ENTRY_LIMIT, type AuditEntryLimit } from './application/ports/audit-entry-limit';
import { ALERT_MESSENGER } from './application/ports/alert-messenger';
import { ON_CALL_ROSTER } from './application/ports/on-call-roster';
import { SECURITY_ALERT_REPOSITORY } from './application/ports/security-alert.repository';
import { ALERT_ROW_KEYS, type AlertListDependencies } from './application/alert-list-flow';
import type { SecurityDependencies } from './application/security-dependencies';
import {
  SECURITY_BACKUP_LISTS,
  type BackupReportDependencies,
} from './application/backup-report-flow';
import { BACKUP_REPORT_REPOSITORY } from './application/ports/backup-report.repository';
import { AuditBackupRuns } from './application/use-cases/audit-backup-runs.use-case';
import { ExportAuditChecks } from './application/use-cases/export-audit-checks.use-case';
import { ExportAuditLog } from './application/use-cases/export-audit-log.use-case';
import { ExportBackupRuns } from './application/use-cases/export-backup-runs.use-case';
import { QueryAuditChecks } from './application/use-cases/query-audit-checks.use-case';
import { QueryBackupRuns } from './application/use-cases/query-backup-runs.use-case';
import { ViewBackupStatus } from './application/use-cases/view-backup-status.use-case';
import { AdminBackupsController } from './presentation/backups.controller';
import { SECURITY_ALERT_LISTS } from './application/alert-saved-filter-list';
import { SECURITY_AUDIT_CHECK_LISTS } from './application/audit-check-saved-filter-list';
import { SECURITY_AUDIT_LOG_LISTS } from './application/audit-log-saved-filter-list';
import { AlertRespondProbe } from './application/use-cases/alert-respond-probe.use-case';
import { AcknowledgeSecurityAlert } from './application/use-cases/acknowledge-security-alert.use-case';
import { DeliverSecurityAlerts } from './application/use-cases/deliver-security-alerts.use-case';
import { EvaluateSecurityRules } from './application/use-cases/evaluate-security-rules.use-case';
import { ExportSecurityAlerts } from './application/use-cases/export-security-alerts.use-case';
import { ListAuditLogChoices } from './application/use-cases/list-audit-log-choices.use-case';
import { ListAuditLog } from './application/use-cases/list-audit-log.use-case';
import { ListSecurityAlerts } from './application/use-cases/list-security-alerts.use-case';
import { QuerySecurityAlerts } from './application/use-cases/query-security-alerts.use-case';
import { RequestAuditCheck } from './application/use-cases/request-audit-check.use-case';
import { ResolveSecurityAlert } from './application/use-cases/resolve-security-alert.use-case';
import { SendSecurityDigests } from './application/use-cases/send-security-digests.use-case';
import { ViewAuditCheck } from './application/use-cases/view-audit-check.use-case';
import { ViewAuditIntegrity } from './application/use-cases/view-audit-integrity.use-case';
import { ViewAuditLogEntry } from './application/use-cases/view-audit-log-entry.use-case';
import { ViewOnCall } from './application/use-cases/view-on-call.use-case';
import { ViewSecurityAlert } from './application/use-cases/view-security-alert.use-case';
import { ViewSecuritySummary } from './application/use-cases/view-security-summary.use-case';
import { SECURITY_AUDIT_ACTIONS, SECURITY_PERMISSIONS } from './contracts';
import { SECURITY_STEP_UP_ACTIONS } from './contracts/step-up';
import { AUDIT_ACTION_LABELS } from './infrastructure/audit-action-labels';
import { SubjectAuditEntryLimit } from './infrastructure/subject-audit-entry-limit';
import { securityProviders } from './infrastructure/security-providers';
import {
  auditBackupRunsJob,
  deliverAlertsJob,
  evaluateRulesJob,
  sendDigestsJob,
} from './presentation/jobs/security.jobs';
import { AdminAuditChecksController } from './presentation/audit-checks.controller';
import { AdminAuditIntegrityController } from './presentation/audit-integrity.controller';
import { AdminAuditLogController } from './presentation/audit-log.controller';
import { AdminSecurityController } from './presentation/security.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: SecurityDependencies) => U;

const PORTS: readonly [keyof SecurityDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['alerts', SECURITY_ALERT_REPOSITORY],
  ['events', SECURITY_EVENT_FEED],
  ['roster', ON_CALL_ROSTER],
  ['messenger', ALERT_MESSENGER],
  ['audit', AUDIT_WRITER],
  ['names', ADMIN_NAMES],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
];

/** Every security use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SecurityDependencies,
      ),
  };
}

type AlertListUseCaseClass<U> = new (gate: UseCaseGate, deps: AlertListDependencies) => U;

/** The alert list and its export (super list 37) share one dependency object. */
function alertListUseCaseProvider<U>(type: AlertListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      SECURITY_ALERT_REPOSITORY,
      ON_CALL_ROSTER,
      ADMIN_NAMES,
      AlertRespondProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AlertListDependencies['unitOfWork'],
      alerts: AlertListDependencies['alerts'],
      roster: AlertListDependencies['roster'],
      names: AlertListDependencies['names'],
      respond: AlertRespondProbe,
      sheetWriter: AlertListDependencies['sheetWriter'],
      clock: AlertListDependencies['clock'],
    ) => {
      const [respondKey] = ALERT_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        alerts,
        roster,
        names,
        probes: { [respondKey]: respond },
        sheetWriter,
        clock,
      });
    },
  };
}

type BackupUseCaseClass<U> = new (gate: UseCaseGate, deps: BackupReportDependencies) => U;

/** The four use cases of Audit Logs > Backups share one dependency object. */
function backupUseCaseProvider<U>(type: BackupUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      BACKUP_REPORT_REPOSITORY,
      AUDIT_WRITER,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: BackupReportDependencies['unitOfWork'],
      backups: BackupReportDependencies['backups'],
      audit: BackupReportDependencies['audit'],
      sheetWriter: BackupReportDependencies['sheetWriter'],
      clock: BackupReportDependencies['clock'],
    ) => new type(gate, { unitOfWork, backups, audit, sheetWriter, clock }),
  };
}

const AUDIT_LOG_PORTS: readonly [keyof AuditLogExportDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['log', AUDIT_LOG_READER],
  ['catalogue', AuditActionCatalogue],
  ['directory', AuditLogDirectory],
  ['targets', AuditTargetNames],
  ['names', ADMIN_NAMES],
  ['authorisation', AUTHORISATION_CHECK],
  ['limit', AUDIT_ENTRY_LIMIT],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['markets', MarketRegistry],
  ['stepUp', STEP_UP_CONSUMER],
  ['sheetWriter', SHEET_WRITER],
  ['words', AUDIT_LOG_FILE_WORDS],
];

/** The Activity list, one record of it and its file share one dependency object. */
function auditLogUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: AuditLogExportDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...AUDIT_LOG_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          AUDIT_LOG_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AuditLogExportDependencies,
      ),
  };
}

const AUDIT_CHECK_PORTS: readonly [keyof AuditCheckListDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['checks', AUDIT_CHECKS],
  ['alerts', SECURITY_ALERT_REPOSITORY],
  ['names', ADMIN_NAMES],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['sheetWriter', SHEET_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The state of the audit check, "Check now" and the list of checks share one dependency object. */
function auditIntegrityUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: AuditCheckListDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...AUDIT_CHECK_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          AUDIT_CHECK_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AuditCheckListDependencies,
      ),
  };
}

/**
 * Security (the SOC; docs/design/data/security.md): package 2, the rules over the security events
 * of package 1, the alerts they open, their delivery by severity with the s1 escalation, the
 * digests, and the admin API to acknowledge and resolve them. Tables in the `security` schema.
 * The events are read through the platform's feed, bound into this module alone. The audit log of the
 * Market (docs/design/domain/platform-audit.md 10) is read here too, through its own reader.
 */
@Module({
  imports: [IdentityModule, ListsModule],
  controllers: [
    AdminSecurityController,
    AdminBackupsController,
    AdminAuditLogController,
    AdminAuditIntegrityController,
    AdminAuditChecksController,
  ],
  providers: [
    ...[CountOpenSecurityAlerts].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SECURITY_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: SecurityWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: SECURITY_WORK_QUEUE_FACADE,
      inject: [CountOpenSecurityAlerts],
      useFactory: (openAlerts: CountOpenSecurityAlerts) =>
        new SecurityWorkQueueFacadeImplementation(openAlerts),
    },
    PersistenceModule.auditWriterFor('security'),
    PersistenceModule.securityEventFeedFor('security'),
    PersistenceModule.auditLogReaderFor('security'),
    PersistenceModule.auditChecksFor('security'),
    SubjectRateLimits,
    {
      provide: AUDIT_ENTRY_LIMIT,
      inject: [SubjectRateLimits],
      useFactory: (counters: SubjectRateLimits): AuditEntryLimit =>
        new SubjectAuditEntryLimit(counters),
    },
    { provide: AUDIT_ACTION_TEXTS, useValue: AUDIT_ACTION_LABELS satisfies AuditActionTexts },
    {
      provide: AuditLogDirectory,
      inject: [AuditActionCatalogue, AUDIT_ACTION_TEXTS],
      useFactory: (catalogue: AuditActionCatalogue, texts: AuditActionTexts) =>
        new AuditLogDirectory(catalogue, texts),
    },
    auditLogUseCaseProvider(ListAuditLog),
    auditLogUseCaseProvider(ViewAuditLogEntry),
    auditIntegrityUseCaseProvider(ViewAuditIntegrity),
    auditIntegrityUseCaseProvider(RequestAuditCheck),
    auditIntegrityUseCaseProvider(QueryAuditChecks),
    auditIntegrityUseCaseProvider(ViewAuditCheck),
    auditIntegrityUseCaseProvider(ExportAuditChecks),
    auditLogUseCaseProvider(ListAuditLogChoices),
    auditLogUseCaseProvider(ExportAuditLog),
    { provide: AUDIT_LOG_FILE_WORDS, useValue: AUDIT_LOG_WORDS satisfies AuditLogWords },
    registerAuditActions('security', SECURITY_AUDIT_ACTIONS),
    registerPermissions('security', SECURITY_PERMISSIONS),
    registerStepUpActions('security', SECURITY_STEP_UP_ACTIONS),
    registerLists('security', [
      ...SECURITY_ALERT_LISTS,
      ...SECURITY_AUDIT_CHECK_LISTS,
      ...SECURITY_AUDIT_LOG_LISTS,
      ...SECURITY_BACKUP_LISTS,
    ]),
    ...securityProviders,
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    ...[
      EvaluateSecurityRules,
      DeliverSecurityAlerts,
      SendSecurityDigests,
      ListSecurityAlerts,
      ViewSecurityAlert,
      ViewSecuritySummary,
      ViewOnCall,
      AcknowledgeSecurityAlert,
      ResolveSecurityAlert,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    {
      provide: AlertRespondProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new AlertRespondProbe(gate),
    },
    ...[ViewBackupStatus, QueryBackupRuns, ExportBackupRuns, AuditBackupRuns].map((type) =>
      backupUseCaseProvider(type as BackupUseCaseClass<unknown>),
    ),
    alertListUseCaseProvider(QuerySecurityAlerts),
    alertListUseCaseProvider(ExportSecurityAlerts),
    registerJobsFrom(
      'security',
      [EvaluateSecurityRules, DeliverSecurityAlerts, SendSecurityDigests, AuditBackupRuns],
      (
        evaluate: EvaluateSecurityRules,
        deliver: DeliverSecurityAlerts,
        send: SendSecurityDigests,
        audit: AuditBackupRuns,
      ) => [
        evaluateRulesJob(evaluate),
        deliverAlertsJob(deliver),
        sendDigestsJob(send),
        auditBackupRunsJob(audit),
      ],
    ),
  ],
  exports: [SECURITY_WORK_QUEUE_FACADE],
})
export class SecurityModule {}
