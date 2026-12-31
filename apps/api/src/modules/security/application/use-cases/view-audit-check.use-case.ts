import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import { SECURITY_AUDIT_INTEGRITY_VIEW } from '../../contracts/permissions';
import {
  viewAuditCheck,
  type AuditCheckListDependencies,
  type AuditCheckDetail,
} from '../audit-check-list-flow';

export type { AuditCheckDetail, AuditCheckItem } from '../audit-check-list-flow';

/** `security.view-audit-check` (`security.audit-integrity.view`): one check of the audit log with its findings. */
export class ViewAuditCheck extends UseCase<
  string,
  AuditCheckDetail,
  { readonly code: 'security.audit-check-not-found' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.view-audit-check',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_INTEGRITY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditCheckListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: string) {
    return viewAuditCheck(this.deps, context, input);
  }
}
