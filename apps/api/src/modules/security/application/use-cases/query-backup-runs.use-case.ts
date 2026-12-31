import type { CallContext } from '@mondapac/shared-kernel';
import type { ListPage } from '../../../../platform/list-query';
import type { BackupRun } from '../../domain/backup-run';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SECURITY_BACKUPS_VIEW } from '../../contracts/permissions';
import {
  listBackupRuns,
  type BackupListFailure,
  type BackupListInput,
  type BackupReportDependencies,
} from '../backup-report-flow';

/** `security.query-backup-runs`: the log of the backups as a super list (security.backups.view). */
export class QueryBackupRuns extends UseCase<
  BackupListInput,
  ListPage<BackupRun>,
  BackupListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'security.query-backup-runs',
    rule: { kind: 'permissions', allOf: [SECURITY_BACKUPS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BackupReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BackupListInput) {
    return listBackupRuns(this.deps, context, input);
  }
}
