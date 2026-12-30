import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  REPORTING_MONTH_END_DOWNLOAD,
  REPORTING_MONTH_END_VIEW,
} from '../../contracts/permissions';
import { MonthEndPackageDownloaded } from '../../domain/audit';
import type { MonthEndMonth } from '../../domain/month-end';
import { monthEndFileName } from '../../domain/month-end-package';
import { monthStart } from '../month-end-view';
import type { MarketZone } from '../ports/market-zone';
import type { MonthEndStore } from '../ports/month-end-store';

export interface DownloadMonthEndDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: MonthEndStore;
  readonly objectStore: ObjectStore;
  readonly audit: AuditWriter;
  readonly zone: MarketZone;
}

export interface DownloadMonthEndInput {
  readonly month: MonthEndMonth;
  readonly version: number;
}

export interface MonthEndDownload {
  readonly fileName: string;
  readonly bytes: Buffer;
}

/**
 * `purged`: the time to keep it is over. `file-unavailable`: the storage did not answer.
 * `file-damaged`: it is gone or not the file that was written, so nobody gets it; the month can be made again.
 */
export type DownloadMonthEndFailure =
  | AccessDenied
  | {
      readonly code:
        | 'month-end.not-found'
        | 'month-end.purged'
        | 'month-end.file-unavailable'
        | 'month-end.file-damaged';
    };

/**
 * `reporting.download-month-end` (accounting 3.2): the files of one version. Keys `reporting.month-end.view`
 * and `reporting.month-end.download`; a platform admin acting as themselves. The checksum is compared and
 * the audit row written before a byte leaves: when either fails, there is no file.
 */
export class DownloadMonthEnd extends UseCase<
  DownloadMonthEndInput,
  MonthEndDownload,
  DownloadMonthEndFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.download-month-end',
    rule: {
      kind: 'permissions',
      allOf: [REPORTING_MONTH_END_VIEW.key, REPORTING_MONTH_END_DOWNLOAD.key],
    },
  };

  readonly #logger = new Logger('DownloadMonthEnd');

  constructor(
    gate: UseCaseGate,
    private readonly deps: DownloadMonthEndDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { month, version }: DownloadMonthEndInput,
  ): Promise<Result<MonthEndDownload, DownloadMonthEndFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, store, objectStore, audit, zone } = this.deps;
    const found = await unitOfWork.run(
      market,
      async () => ok(await store.version(market, month, version)),
      { readOnly: true },
    );
    if (!found.ok) return err({ code: 'access.unavailable' });
    const { value: row } = found;
    if (row === null || row.file === null) return err({ code: 'month-end.not-found' });
    if (row.purgedAt !== null) return err({ code: 'month-end.purged' });
    let bytes: Buffer | null = null;
    let answered = true;
    try {
      bytes = await objectStore.get(row.file.objectKey);
    } catch {
      answered = false;
      // Told below, like a file that is not there.
    }
    // A file that is gone does not come back by trying again: like a damaged one, it is made again.
    const good =
      bytes !== null && createHash('sha256').update(bytes).digest('hex') === row.file.sha256;
    const problem = !answered
      ? 'month-end.file-unavailable'
      : good
        ? null
        : 'month-end.file-damaged';
    if (bytes === null || problem !== null) {
      this.#logger.error({
        msg: 'reporting.month-end-download',
        outcome: problem,
        packageId: row.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: problem ?? 'month-end.file-unavailable' });
    }
    const written = await unitOfWork.run<null, never>(market, async () => {
      await audit.record(
        context,
        MonthEndPackageDownloaded.entry(row.id, {
          after: { monthStart: monthStart(month, zone.zoneOf(market)), version },
        }),
      );
      return ok(null);
    });
    if (!written.ok) return err({ code: 'access.unavailable' });
    return ok({ fileName: monthEndFileName(market.marketId, month, version), bytes });
  }
}
