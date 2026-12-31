import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of the security module (security centre design section 3, decision
// T8: the page has its own permissions). Package 2 declares the first two; security.actions and
// security.addons come with packages 3 and 6, payments.kill with package 3.

/** See the security centre: alerts, their timeline, the rules' last run and the on-call view. */
export const SECURITY_VIEW = definePermission('security', {
  key: 'security.centre.view',
  scope: 'platform',
  protected: false,
});

/**
 * Acknowledge an alert of any severity and resolve s2 to s4 alerts. An s1 alert is resolved only
 * by the incident commander or the security owner of the on-call roster (design D2).
 */
export const SECURITY_RESPOND = definePermission('security', {
  key: 'security.alerts.respond',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter of the alert list with every admin who can see the security centre. A
 * private filter needs no key beyond the view key; sharing is its own protected key so a filter
 * that frames what the on-call sees is not shared by whoever can only read alerts.
 */
export const SECURITY_ALERTS_SAVED_FILTER_SHARE = definePermission('security', {
  key: 'security.alerts-saved-filter.share',
  scope: 'platform',
  protected: true,
});

/** See the log and the state of the automatic backups. Protected: it tells when a server is unprotected. */
export const SECURITY_BACKUPS_VIEW = definePermission('security', {
  key: 'security.backups.view',
  scope: 'platform',
  protected: true,
});

/** Share a saved filter of the backup log with every admin who can see it. */
export const SECURITY_BACKUPS_SAVED_FILTER_SHARE = definePermission('security', {
  key: 'security.backups-saved-filter.share',
  scope: 'platform',
  protected: true,
});

/**
 * Read the audit of the Market: who did what, when, on which record. Protected, and seeded for the
 * Platform Administrator only: the audit covers every module, whatever else the reader may see.
 * Amounts and postcodes of a record also need the owning module's own key.
 */
export const SECURITY_AUDIT_LOG_VIEW = definePermission('security', {
  key: 'security.audit-log.view',
  scope: 'platform',
  protected: true,
});

/**
 * See what the last checks of the audit log found. Protected, and seeded for the Platform
 * Administrator only, like the audit log itself: a finding names records of every module.
 */
export const SECURITY_AUDIT_INTEGRITY_VIEW = definePermission('security', {
  key: 'security.audit-integrity.view',
  scope: 'platform',
  protected: true,
});

/** Ask for a check of the audit log now. Protected: a full check reads the whole chain. */
export const SECURITY_AUDIT_INTEGRITY_RUN = definePermission('security', {
  key: 'security.audit-integrity.run',
  scope: 'platform',
  protected: true,
});

/** Share a saved filter of the list of checks with every admin who can see the checks. */
export const SECURITY_AUDIT_INTEGRITY_SAVED_FILTER_SHARE = definePermission('security', {
  key: 'security.audit-integrity-saved-filter.share',
  scope: 'platform',
  protected: true,
});

/**
 * Take the Activity list out as a file, with the values its reader may see. Protected, and asked
 * beside the view key: a file leaves the platform, and nobody can take it back.
 */
export const SECURITY_AUDIT_LOG_EXPORT = definePermission('security', {
  key: 'security.audit-log.export',
  scope: 'platform',
  protected: true,
});

/** Share a saved filter of the Activity list with every admin who can read the audit. */
export const SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE = definePermission('security', {
  key: 'security.audit-log-saved-filter.share',
  scope: 'platform',
  protected: true,
});

export const SECURITY_PERMISSIONS = declarePermissions('security', [
  SECURITY_BACKUPS_SAVED_FILTER_SHARE,
  SECURITY_BACKUPS_VIEW,
  SECURITY_ALERTS_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_INTEGRITY_RUN,
  SECURITY_AUDIT_INTEGRITY_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_INTEGRITY_VIEW,
  SECURITY_AUDIT_LOG_EXPORT,
  SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_LOG_VIEW,
  SECURITY_RESPOND,
  SECURITY_VIEW,
]);
