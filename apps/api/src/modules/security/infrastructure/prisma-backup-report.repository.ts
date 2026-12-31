import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BackupReportRepository } from '../application/ports/backup-report.repository';
import type {
  BackupKind,
  BackupOutcome,
  BackupReport,
  BackupRun,
  BackupRunFilter,
  BackupSort,
  BackupStep,
} from '../domain/backup-run';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);
const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

type Row = Prisma.BackupRunGetPayload<object>;

const toRun = (row: Row): BackupRun => ({
  id: row.id,
  kind: row.kind as BackupKind,
  outcome: row.outcome as BackupOutcome,
  asked: row.asked,
  databaseName: row.databaseName,
  startedAt: toInstant(row.startedAt),
  finishedAt: toInstant(row.finishedAt),
  backupName: row.backupName,
  // Exact far beyond any database: 2^53 bytes are 8 petabytes.
  bytes: row.bytes === null ? null : Number(row.bytes),
  lastChangeAt: orNull(row.lastChangeAt),
  failedStep: row.failedStep as BackupStep | null,
});

const whereOf = ({
  view,
  outcome,
  asked,
  from,
  to,
}: BackupRunFilter): Prisma.BackupRunWhereInput => ({
  AND: [
    view === 'all' ? {} : view === 'failed' ? { outcome: 'failed' } : { kind: view },
    outcome === null ? {} : { outcome },
    asked === null ? {} : { asked },
    from === null ? {} : { startedAt: { gte: toDate(from) } },
    to === null ? {} : { startedAt: { lt: toDate(to) } },
  ],
});

/** {@link BackupReportRepository} on the two tables the backup container writes. */
export class PrismaBackupReportRepository implements BackupReportRepository {
  constructor(private readonly prisma: PrismaService) {}

  async state(market: MarketContext): Promise<BackupReport | null> {
    const row = await this.prisma.tx(market).backupStatus.findUnique({ where: { id: 1 } });
    if (row === null) return null;
    return {
      databaseName: row.databaseName,
      reportedAt: toInstant(row.reportedAt),
      problems: row.problems,
      running:
        row.runningKind === null || row.runningSince === null
          ? null
          : { kind: row.runningKind as BackupKind, since: toInstant(row.runningSince) },
      lastBackupAt: orNull(row.lastBackupAt),
      lastDrillAt: orNull(row.lastDrillAt),
    };
  }

  async list(
    market: MarketContext,
    filter: BackupRunFilter,
    { key, direction }: { readonly key: BackupSort; readonly direction: 'asc' | 'desc' },
    offset: number,
    limit: number,
  ): Promise<readonly BackupRun[]> {
    const first: Prisma.BackupRunOrderByWithRelationInput =
      key === 'size' ? { bytes: { sort: direction, nulls: 'last' } } : { startedAt: direction };
    const rows = await this.prisma.tx(market).backupRun.findMany({
      where: whereOf(filter),
      orderBy: [first, { id: 'asc' }],
      skip: offset,
      take: limit,
    });
    return rows.map(toRun);
  }

  count(market: MarketContext, filter: BackupRunFilter): Promise<number> {
    return this.prisma.tx(market).backupRun.count({ where: whereOf(filter) });
  }

  async byIds(market: MarketContext, ids: readonly string[]): Promise<readonly BackupRun[]> {
    const rows = await this.prisma
      .tx(market)
      .backupRun.findMany({ where: { id: { in: [...ids] } } });
    return rows.map(toRun);
  }

  async unaudited(market: MarketContext, limit: number): Promise<readonly BackupRun[]> {
    const rows = await this.prisma.tx(market).backupRun.findMany({
      where: {
        NOT: [
          { auditedIn: { has: market.marketId } },
          { kind: 'backup', outcome: 'done', asked: false },
        ],
      },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRun);
  }

  async markAudited(market: MarketContext, id: string): Promise<boolean> {
    const { count } = await this.prisma.tx(market).backupRun.updateMany({
      where: { id, NOT: { auditedIn: { has: market.marketId } } },
      data: { auditedIn: { push: market.marketId } },
    });
    return count === 1;
  }
}
