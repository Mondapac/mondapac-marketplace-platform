import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_AUDIT_INTEGRITY_RUN } from '../../contracts/permissions';
import {
  requestAuditCheck,
  type AuditIntegrityDependencies,
  type AuditCheckRequestFailure,
} from '../audit-integrity-flow';

/** `security.request-audit-check` (`security.audit-integrity.run`); see {@link requestAuditCheck}. */
export class RequestAuditCheck extends UseCase<
  void,
  { readonly requestedAt: Temporal.Instant },
  AuditCheckRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.request-audit-check',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_INTEGRITY_RUN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditIntegrityDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return requestAuditCheck(this.deps, context);
  }
}
