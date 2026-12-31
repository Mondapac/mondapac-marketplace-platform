import { ok } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_AUDIT_LOG_VIEW } from '../../contracts/permissions';
import type { AuditLogChoices } from '../audit-log-directory';
import type { AuditLogDependencies } from '../audit-log-flow';

export type { AuditLogChoices };

/**
 * `security.list-audit-log-choices` (`security.audit-log.view`): what the filter panel of the Activity
 * list offers. It reads the catalogue in memory and no row, so it is not itself an audited view.
 */
export class ListAuditLogChoices extends UseCase<undefined, AuditLogChoices, never> {
  static override readonly access: AccessDeclaration = {
    name: 'security.list-audit-log-choices',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_LOG_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditLogDependencies,
  ) {
    super(gate);
  }

  protected handle() {
    return Promise.resolve(ok(this.deps.directory.choices()));
  }
}
