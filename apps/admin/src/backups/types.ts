// The answers of GET security/admin/backups* (Audit Logs > Backups).

export const BACKUPS_VIEW_PERMISSION = 'security.backups.view';

export type BackupKind = 'backup' | 'drill' | 'restore';

export interface BackupStatus {
  readonly state: 'off' | 'silent' | 'problem' | 'well';
  readonly problems: readonly string[];
  readonly databaseName: string | null;
  readonly reportedAt: string | null;
  readonly running: { readonly kind: BackupKind; readonly since: string } | null;
  readonly lastBackupAt: string | null;
  readonly lastDrillAt: string | null;
}

export interface BackupRun {
  readonly id: string;
  readonly kind: BackupKind;
  readonly outcome: 'done' | 'failed';
  readonly asked: boolean;
  readonly databaseName: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly backupName: string | null;
  readonly bytes: number | null;
  readonly lastChangeAt: string | null;
  readonly failedStep: string | null;
}
