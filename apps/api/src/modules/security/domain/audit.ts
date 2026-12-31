import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { ALERT_RESOLUTIONS } from './alert';
import { BACKUP_KINDS, BACKUP_STEPS } from './backup-run';
import { SEVERITIES } from './severity';

// The audited actions of the security module, registered at boot with
// `registerAuditActions('security', SECURITY_AUDIT_ACTIONS)`. Codes and integers only: the
// resolution note stays on the alert, behind security.centre.view.

/** The audit target type of a security alert. */
export const SECURITY_ALERT_TARGET = 'security.alert';

/** A responder acknowledged an alert: its escalation stops. */
export const AlertAcknowledged = defineAuditAction({
  action: 'security.alert.acknowledged',
  targetType: SECURITY_ALERT_TARGET,
  actors: ['authenticated'],
  after: { severity: auditField.enumOf(SEVERITIES), version: auditField.integer() },
});

/** A responder resolved an alert with an outcome. */
export const AlertResolved = defineAuditAction({
  action: 'security.alert.resolved',
  targetType: SECURITY_ALERT_TARGET,
  actors: ['authenticated'],
  after: {
    severity: auditField.enumOf(SEVERITIES),
    resolution: auditField.enumOf(ALERT_RESOLUTIONS),
    version: auditField.integer(),
  },
});

/** The audit target type of a run of the automatic backups. */
export const BACKUP_RUN_TARGET = 'security.backup-run';

// The runs happen on the server, outside the platform, so the system records them afterwards. Who asked
// for one is known only to the server. A nightly backup that went well is not in the audit log.

/** A full backup that a person asked for on the server was made. */
export const BackupMadeOnRequest = defineAuditAction({
  action: 'security.backup.made-on-request',
  targetType: BACKUP_RUN_TARGET,
  actors: ['system'],
  after: { startedAt: auditField.instant() },
});

/** A backup was restored beside the live database, read completely and deleted again. */
export const BackupTestPassed = defineAuditAction({
  action: 'security.backup.test-passed',
  targetType: BACKUP_RUN_TARGET,
  actors: ['system'],
  after: { startedAt: auditField.instant(), asked: auditField.boolean() },
});

/** A full backup or a restore test failed. */
export const BackupRunFailed = defineAuditAction({
  action: 'security.backup.failed',
  targetType: BACKUP_RUN_TARGET,
  actors: ['system'],
  after: {
    kind: auditField.enumOf(BACKUP_KINDS),
    step: auditField.enumOf(BACKUP_STEPS),
    startedAt: auditField.instant(),
    asked: auditField.boolean(),
  },
});

/** This database was brought back from a backup: what happened after `lastChangeAt` is not in it. */
export const DatabaseRestored = defineAuditAction({
  action: 'security.backup.restored',
  targetType: BACKUP_RUN_TARGET,
  actors: ['system'],
  after: {
    startedAt: auditField.instant(),
    lastChangeAt: auditField.optional(auditField.instant()),
  },
});

/** The audit log itself, as something an admin looks at. */
export const AUDIT_LOG_TARGET_ID = 'market';

/** An admin opened the Activity list: once per admin, Market and hour (platform-audit.md 10). */
export const AuditLogViewed = defineAuditAction({
  action: 'security.audit-log.viewed',
  targetType: 'security.audit-log',
  targetId: auditField.enumOf([AUDIT_LOG_TARGET_ID] as const),
  actors: ['authenticated'],
});

/** An admin opened one record: once per admin, record and hour. The target is the audit row. */
export const AuditLogEntryViewed = defineAuditAction({
  action: 'security.audit-log.entry-viewed',
  targetType: 'security.audit-log-entry',
  actors: ['authenticated'],
});

/** An admin asked for a check of the audit log. The target is the request. */
export const AuditCheckRequested = defineAuditAction({
  action: 'security.audit-integrity.check-requested',
  targetType: 'security.audit-check',
  actors: ['authenticated'],
});

/** An admin took records of the audit log out as a file (with a fresh two-step code). */
export const AuditLogExported = defineAuditAction({
  action: 'security.audit-log.exported',
  targetType: 'security.audit-log',
  targetId: auditField.enumOf([AUDIT_LOG_TARGET_ID] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx']),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['rows', 'filter']),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** An admin took the list of checks of the audit log out as a file (with a fresh two-step code). */
export const AuditChecksExported = defineAuditAction({
  action: 'security.audit-integrity.exported',
  targetType: 'security.audit-log',
  targetId: auditField.enumOf([AUDIT_LOG_TARGET_ID] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx']),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['rows', 'filter']),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

export const SECURITY_AUDIT_ACTIONS = [
  AlertAcknowledged,
  AlertResolved,
  AuditCheckRequested,
  AuditChecksExported,
  BackupMadeOnRequest,
  BackupTestPassed,
  BackupRunFailed,
  DatabaseRestored,
  AuditLogEntryViewed,
  AuditLogExported,
  AuditLogViewed,
] as const;
