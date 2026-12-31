import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_BACKUPS_VIEW } from '../../contracts/permissions';
import {
  viewBackupStatus,
  type BackupReportDependencies,
  type BackupStatusView,
} from '../backup-report-flow';

export type { BackupStatusView };

/** `security.view-backup-status`: how the automatic backups stand now (security.backups.view). */
export class ViewBackupStatus extends UseCase<Record<string, never>, BackupStatusView, never> {
  static override readonly access: AccessDeclaration = {
    name: 'security.view-backup-status',
    rule: { kind: 'permissions', allOf: [SECURITY_BACKUPS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BackupReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewBackupStatus(this.deps, context);
  }
}
