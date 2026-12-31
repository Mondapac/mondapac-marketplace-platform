import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { ALERT_RESOLUTIONS } from './alert';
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

export const SECURITY_AUDIT_ACTIONS = [
  AlertAcknowledged,
  AlertResolved,
  AuditCheckRequested,
  AuditLogEntryViewed,
  AuditLogViewed,
] as const;
