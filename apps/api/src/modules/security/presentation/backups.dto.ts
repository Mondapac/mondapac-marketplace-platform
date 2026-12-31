import { ApiProperty } from '@nestjs/swagger';
import type { ListPage } from '../../../platform/list-query';
import type { BackupStatusView } from '../application/use-cases/view-backup-status.use-case';
import {
  BACKUP_KINDS,
  BACKUP_OUTCOMES,
  BACKUP_STATES,
  BACKUP_STEPS,
  type BackupRun,
} from '../domain/backup-run';

const TIME = { format: 'date-time' } as const;
const NULLABLE_TIME = { format: 'date-time', nullable: true, type: String } as const;

export class BackupRunBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: BACKUP_KINDS }) kind!: string;
  @ApiProperty({ enum: BACKUP_OUTCOMES }) outcome!: string;
  @ApiProperty({ description: 'A person asked for it on the server.' }) asked!: boolean;
  @ApiProperty() databaseName!: string;
  @ApiProperty(TIME) startedAt!: string;
  @ApiProperty(TIME) finishedAt!: string;
  @ApiProperty({ nullable: true, type: String }) backupName!: string | null;
  @ApiProperty({ nullable: true, type: Number }) bytes!: number | null;
  @ApiProperty(NULLABLE_TIME) lastChangeAt!: string | null;
  @ApiProperty({ enum: BACKUP_STEPS, nullable: true }) failedStep!: string | null;
}

export class BackupRunPageBody {
  @ApiProperty({ type: [BackupRunBody] }) items!: BackupRunBody[];
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class BackupRunningBody {
  @ApiProperty({ enum: BACKUP_KINDS }) kind!: string;
  @ApiProperty(TIME) since!: string;
}

export class BackupStatusBody {
  @ApiProperty({
    enum: BACKUP_STATES,
    description: 'off: never switched on. silent: the last report is older than 16 minutes.',
  })
  state!: string;
  @ApiProperty({ type: [String], description: 'Fixed codes; empty when all is well.' })
  problems!: string[];
  @ApiProperty({ nullable: true, type: String }) databaseName!: string | null;
  @ApiProperty(NULLABLE_TIME) reportedAt!: string | null;
  @ApiProperty({ nullable: true, type: BackupRunningBody }) running!: BackupRunningBody | null;
  @ApiProperty(NULLABLE_TIME) lastBackupAt!: string | null;
  @ApiProperty(NULLABLE_TIME) lastDrillAt!: string | null;
}

export const backupStatusBody = (view: BackupStatusView): BackupStatusBody => ({
  state: view.state,
  problems: [...view.problems],
  databaseName: view.databaseName,
  reportedAt: view.reportedAt?.toString() ?? null,
  running: view.running && { kind: view.running.kind, since: view.running.since.toString() },
  lastBackupAt: view.lastBackupAt?.toString() ?? null,
  lastDrillAt: view.lastDrillAt?.toString() ?? null,
});

export const backupRunPageBody = (page: ListPage<BackupRun>): BackupRunPageBody => ({
  ...page,
  items: page.items.map((run) => ({
    ...run,
    startedAt: run.startedAt.toString(),
    finishedAt: run.finishedAt.toString(),
    lastChangeAt: run.lastChangeAt?.toString() ?? null,
  })),
});
