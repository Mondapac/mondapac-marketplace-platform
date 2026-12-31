import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_AUDIT_LOG_VIEW } from '../../contracts/permissions';
import {
  viewAuditLogEntry,
  type AuditLogDependencies,
  type AuditLogEntryFailure,
  type AuditLogEntryView,
} from '../audit-log-flow';

export type { AuditLogEntryView };

/** `security.view-audit-log-entry` (`security.audit-log.view`); see {@link viewAuditLogEntry}. */
export class ViewAuditLogEntry extends UseCase<
  { readonly entryId: unknown },
  AuditLogEntryView,
  AuditLogEntryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.view-audit-log-entry',
    rule: { kind: 'permissions', allOf: [SECURITY_AUDIT_LOG_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AuditLogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly entryId: unknown }) {
    return viewAuditLogEntry(this.deps, context, input);
  }
}
