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

export const SECURITY_AUDIT_ACTIONS = [
  AlertAcknowledged,
  AlertResolved,
  BackupMadeOnRequest,
  BackupTestPassed,
  BackupRunFailed,
  DatabaseRestored,
] as const;
