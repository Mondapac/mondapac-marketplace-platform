import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import {
  buildExportFile,
  type ExportCell,
  type ExportFile,
  type ExportFormat,
  type SheetWriter,
} from '../../../platform/list-export';
import { TAX_AUDIT_PERIOD } from '../domain/audit';
import type { DailyExportCell } from '../domain/daily-export';
import { daysOf, dayStartsOf } from '../domain/period';
import type { TaxPeriod } from '../domain/tax-period';
import type { ExportedRange } from './daily-export-flow';
import type { TaxReportDependencies, TaxReportFailure } from './tax-report-flow';

export interface TaxExportDependencies extends TaxReportDependencies {
  readonly audit: AuditWriter;
  readonly sheetWriter: SheetWriter;
}

/** `tax-report.not-ready`: the page shows no figure for the period either. */
export type TaxExportFailure = TaxReportFailure | { readonly code: 'tax-report.not-ready' };

/** What an audit row says of the file: never a figure, a search or a name. */
export interface ExportedTax extends Omit<ExportedRange, 'period'> {
  readonly period: (typeof TAX_AUDIT_PERIOD)[keyof typeof TAX_AUDIT_PERIOD];
}

export interface TaxExportFile {
  readonly period: TaxPeriod;
  readonly format: ExportFormat;
  readonly baseName: string;
  readonly sheetName: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly DailyExportCell[])[];
  readonly entry: (after: ExportedTax) => Parameters<AuditWriter['record']>[1];
}

/** Writes the audit row, then hands out the file: a refused audit row throws, so nothing leaves without. */
export async function taxExport(
  { unitOfWork, zone, audit, sheetWriter }: TaxExportDependencies,
  context: CallContext,
  { period, format, baseName, sheetName, header, rows, entry }: TaxExportFile,
): Promise<ExportFile> {
  const { market } = context;
  const { range } = period;
  const { start, end } = dayStartsOf(range, zone.zoneOf(market));
  const unit = await unitOfWork.run<null, never>(market, async () => {
    await audit.record(
      context,
      entry({
        period: TAX_AUDIT_PERIOD[period.id],
        rangeStart: start,
        rangeEnd: end,
        days: daysOf(range).length,
        format,
        rowCount: rows.length,
      }),
    );
    return ok(null);
  });
  if (!unit.ok) throw new Error('the export cannot be audited');
  const lines: (readonly ExportCell[])[] = [header, ...rows];
  return buildExportFile({
    format,
    baseName: `${baseName}-${range.from}`,
    sheetName,
    day: range.to,
    groups: once(lines),
    sheetWriter,
  });
}

async function* once<T>(group: T): AsyncGenerator<T> {
  await Promise.resolve();
  yield group;
}
