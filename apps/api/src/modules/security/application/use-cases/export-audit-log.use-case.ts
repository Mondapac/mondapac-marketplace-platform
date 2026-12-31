import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { SECURITY_AUDIT_LOG_EXPORT, SECURITY_AUDIT_LOG_VIEW } from '../../contracts/permissions';
import {
  exportAuditLog,
  type AuditLogExportDependencies,
  type AuditLogExportFailure,
} from '../audit-log-export-flow';
import type { AuditLogInput } from '../audit-log-flow';

export { AUDIT_LOG_EXPORT_KEYS } from '../audit-log-export-flow';

/**
 * `security.export-audit-log` (`security.audit-log.view` and `.export`, a fresh two-step code): the
 * Activity list as CSV or XLSX, audited; see {@link exportAuditLog}.
 */
export class ExportAuditLog extends UseCase<AuditLogInput, ExportFile, AuditLogExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'security.export-audit-log',
    rule: {
      kind: 'permissions',
      allOf: [SECURITY_AUDIT_LOG_VIEW.key, SECURITY_AUDIT_LOG_EXPORT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditLogExportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AuditLogInput) {
    return exportAuditLog(this.deps, context, input);
  }
}
