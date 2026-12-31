import type { MarketContext } from '@mondapac/shared-kernel';
import type { BackupReport, BackupRun, BackupRunFilter, BackupSort } from '../../domain/backup-run';

export const BACKUP_REPORT_REPOSITORY = Symbol('BACKUP_REPORT_REPOSITORY');

/**
 * What the backup container reported. The runs and the state belong to the whole database, so every
 * Market reads the same; the Market context only opens the unit of work and names the audit log.
 */
export interface BackupReportRepository {
  state(market: MarketContext): Promise<BackupReport | null>;
  list(
    market: MarketContext,
    filter: BackupRunFilter,
    sort: { readonly key: BackupSort; readonly direction: 'asc' | 'desc' },
    offset: number,
    limit: number,
  ): Promise<readonly BackupRun[]>;
  count(market: MarketContext, filter: BackupRunFilter): Promise<number>;
  byIds(market: MarketContext, ids: readonly string[]): Promise<readonly BackupRun[]>;
  /** The oldest runs that this Market's audit log should hold and does not: never a nightly success. */
  unaudited(market: MarketContext, limit: number): Promise<readonly BackupRun[]>;
  /** False when another worker was first. */
  markAudited(market: MarketContext, id: string): Promise<boolean>;
}
