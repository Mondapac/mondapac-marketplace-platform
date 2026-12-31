import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  auditBackupRuns,
  type AuditedBackupRuns,
  type BackupReportDependencies,
} from '../backup-report-flow';

/** `security.audit-backup-runs`: finished runs go into the audit log. Rule `system`: run by its job only. */
export class AuditBackupRuns extends UseCase<Record<string, never>, AuditedBackupRuns, never> {
  static override readonly access: AccessDeclaration = {
    name: 'security.audit-backup-runs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BackupReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return auditBackupRuns(this.deps, context);
  }
}
