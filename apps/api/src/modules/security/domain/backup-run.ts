import type { Temporal } from '@mondapac/shared-kernel';

// The log and the state of the automatic backups (ADR-0087), as the backup container reports them.
// They are of the whole database, not of one Market. Nothing here starts, changes or deletes a backup.

export const BACKUP_KINDS = ['backup', 'drill', 'restore'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

export const BACKUP_OUTCOMES = ['done', 'failed'] as const;
export type BackupOutcome = (typeof BACKUP_OUTCOMES)[number];

/** What was going on when a run failed (scripts/backup/backup.mjs). */
export const BACKUP_STEPS = [
  'copy',
  'confirm',
  'space',
  'send',
  'fetch',
  'replay',
  'check',
] as const;
export type BackupStep = (typeof BACKUP_STEPS)[number];

export const BACKUP_VIEWS = ['all', 'backup', 'drill', 'restore', 'failed'] as const;
export type BackupView = (typeof BACKUP_VIEWS)[number];

export const BACKUP_SORTS = ['started', 'size'] as const;
export type BackupSort = (typeof BACKUP_SORTS)[number];

/** The filter of who started a run. */
export const BACKUP_STARTED_BY = ['schedule', 'person'] as const;

export const BACKUP_EXPORT_COLUMNS = [
  'finished',
  'size',
  'last-change',
  'started-by',
  'backup',
  'database',
  'step',
] as const;
export type BackupExportColumn = (typeof BACKUP_EXPORT_COLUMNS)[number];

export interface BackupRun {
  readonly id: string;
  readonly kind: BackupKind;
  readonly outcome: BackupOutcome;
  /** A person asked for it on the server. */
  readonly asked: boolean;
  readonly databaseName: string;
  readonly startedAt: Temporal.Instant;
  readonly finishedAt: Temporal.Instant;
  readonly backupName: string | null;
  readonly bytes: number | null;
  readonly lastChangeAt: Temporal.Instant | null;
  readonly failedStep: BackupStep | null;
}

/** Every field is an AND; null leaves it out. */
export interface BackupRunFilter {
  readonly view: BackupView;
  readonly outcome: BackupOutcome | null;
  readonly asked: boolean | null;
  /** Started at or after `from`, before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
}

export interface BackupReport {
  readonly databaseName: string;
  readonly reportedAt: Temporal.Instant;
  /** Codes of scripts/backup/plan.mjs; empty when all is well. */
  readonly problems: readonly string[];
  readonly running: { readonly kind: BackupKind; readonly since: Temporal.Instant } | null;
  readonly lastBackupAt: Temporal.Instant | null;
  readonly lastDrillAt: Temporal.Instant | null;
}

export const BACKUP_STATES = ['off', 'silent', 'problem', 'well'] as const;
export type BackupState = (typeof BACKUP_STATES)[number];

/** The container reports every five minutes; after three missed ones its last word counts no more. */
const SILENT_AFTER_MS = 16 * 60_000;

/** `off`: never switched on. `silent`: the last report is too old to say that all is well. */
export function backupState(report: BackupReport | null, now: Temporal.Instant): BackupState {
  if (report === null) return 'off';
  if (now.epochMilliseconds - report.reportedAt.epochMilliseconds > SILENT_AFTER_MS)
    return 'silent';
  return report.problems.length > 0 ? 'problem' : 'well';
}
