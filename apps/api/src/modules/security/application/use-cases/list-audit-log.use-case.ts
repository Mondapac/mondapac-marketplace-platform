import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_AUDIT_LOG_VIEW } from '../../contracts/permissions';
import {
  listAuditLog,
  type AuditLogDependencies,
  type AuditLogInput,
  type AuditLogListFailure,
  type AuditLogListPage,
} from '../audit-log-flow';

export { AUDIT_LOG_VIEWS } from '../audit-log-directory';
export type { AuditLogListPage };

/** `security.list-audit-log` (`security.audit-log.view`); see {@link listAuditLog}. */
export class ListAuditLog extends UseCase<AuditLogInput, AuditLogListPage, AuditLogListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'security.list-audit-log',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_LOG_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditLogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AuditLogInput) {
    return listAuditLog(this.deps, context, input);
  }
}
