import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Taking the Activity list out as a file: a fresh two-step code for every file. */
export const SECURITY_AUDIT_LOG_EXPORT_STEP_UP = 'security.audit-log.export';

/** Taking the list of the checks of the audit log out as a file: a fresh code for every file. */
export const SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP = 'security.audit-integrity.export';

/** The step-up actions security owns: admin actions, always required, locked. */
export const SECURITY_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: SECURITY_AUDIT_LOG_EXPORT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];
