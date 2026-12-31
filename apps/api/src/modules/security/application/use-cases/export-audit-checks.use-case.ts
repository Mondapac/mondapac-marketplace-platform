import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { SECURITY_AUDIT_INTEGRITY_VIEW } from '../../contracts/permissions';
import {
  exportAuditChecks,
  type AuditCheckListDependencies,
  type AuditCheckListInput,
  type AuditCheckExportFailure,
} from '../audit-check-list-flow';

export { AUDIT_CHECK_EXPORT_KEYS } from '../audit-check-list-flow';

/** `security.export-audit-checks` (`security.audit-integrity.view`): the list of checks as CSV or XLSX, with a fresh two-step code; audited. */
export class ExportAuditChecks extends UseCase<
  AuditCheckListInput,
  ExportFile,
  AuditCheckExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.export-audit-checks',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_INTEGRITY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditCheckListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AuditCheckListInput) {
    return exportAuditChecks(this.deps, context, input);
  }
}
