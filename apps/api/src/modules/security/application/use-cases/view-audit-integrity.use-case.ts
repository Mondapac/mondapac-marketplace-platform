import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_AUDIT_INTEGRITY_VIEW } from '../../contracts/permissions';
import {
  viewAuditIntegrity,
  type AuditIntegrityDependencies,
  type AuditIntegrityFailure,
  type AuditIntegrityView,
} from '../audit-integrity-flow';

export type { AuditIntegrityView };

/** `security.view-audit-integrity` (`security.audit-integrity.view`); see {@link viewAuditIntegrity}. */
export class ViewAuditIntegrity extends UseCase<void, AuditIntegrityView, AuditIntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'security.view-audit-integrity',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_INTEGRITY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditIntegrityDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewAuditIntegrity(this.deps, context);
  }
}
