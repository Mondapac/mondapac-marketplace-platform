import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ListPage } from '../../../../platform/list-query';
import { SECURITY_AUDIT_INTEGRITY_VIEW } from '../../contracts/permissions';
import {
  listAuditChecks,
  type AuditCheckListDependencies,
  type AuditCheckListInput,
  type AuditCheckItem,
  type AuditCheckListFailure,
} from '../audit-check-list-flow';

/** `security.query-audit-checks` (`security.audit-integrity.view`): the checks of the audit log as a super list. */
export class QueryAuditChecks extends UseCase<
  AuditCheckListInput,
  ListPage<AuditCheckItem>,
  AuditCheckListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.query-audit-checks',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_INTEGRITY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditCheckListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AuditCheckListInput) {
    return listAuditChecks(this.deps, context, input);
  }
}
