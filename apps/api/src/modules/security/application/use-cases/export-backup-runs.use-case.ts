import type { CallContext } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_BACKUPS_VIEW } from '../../contracts/permissions';
import {
  exportBackupRuns,
  type BackupListFailure,
  type BackupListInput,
  type BackupReportDependencies,
} from '../backup-report-flow';

/** `security.export-backup-runs`: the log of the backups as a CSV or XLSX file (security.backups.view). */
export class ExportBackupRuns extends UseCase<BackupListInput, ExportFile, BackupListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'security.export-backup-runs',
    rule: { kind: 'permissions', allOf: [SECURITY_BACKUPS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BackupReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BackupListInput) {
    return exportBackupRuns(this.deps, context, input);
  }
}
