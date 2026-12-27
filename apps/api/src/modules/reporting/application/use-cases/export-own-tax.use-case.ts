import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ExportFile, ExportFormat } from '../../../../platform/list-export';
import {
  REPORTING_TAX_REPORT_EXPORT,
  REPORTING_TAX_REPORT_VIEW,
} from '../../contracts/permissions';
import { OwnTaxReportExported } from '../../domain/audit';
import { OWN_TAX_HEADER, ownTaxExportRows } from '../../domain/own-tax-export';
import {
  taxExport,
  type TaxExportDependencies,
  type TaxExportFailure,
} from '../tax-report-export-flow';
import { openTaxPeriod, OWN_TAX_TIMEOUT_MS, readOwnTax, taxReportRead } from '../tax-report-flow';
import type { TaxReportInput } from './view-tax-report.use-case';

export type { TaxExportFailure } from '../tax-report-export-flow';

export interface ExportOwnTaxInput extends TaxReportInput {
  readonly format: ExportFormat;
}

/**
 * `reporting.export-own-tax` (tax section PR 2.3): the card "Mondapac's GST" as a CSV or XLSX file. Keys
 * `reporting.tax-report.view` and `reporting.tax-report.export`; a platform admin acting as
 * themselves. Audited. There is no file while there is no figure.
 */
export class ExportOwnTax extends UseCase<ExportOwnTaxInput, ExportFile, TaxExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-own-tax',
    rule: {
      kind: 'permissions',
      allOf: [REPORTING_TAX_REPORT_VIEW.key, REPORTING_TAX_REPORT_EXPORT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxExportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { period: asked, format }: ExportOwnTaxInput,
  ): Promise<Result<ExportFile, TaxExportFailure>> {
    return taxReportRead(context, 'own-tax-export', async () => {
      if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
      const opened = await openTaxPeriod(this.deps, context, asked);
      if (!opened.ok) return opened;
      const { period, currency, today } = opened.value;
      const { range } = period;
      const own = await readOwnTax(this.deps, context, {
        ...{ range, currency, today, timeoutMs: OWN_TAX_TIMEOUT_MS },
      });
      if (own.status === 'unknown' || own.history !== 'complete') {
        return err({ code: 'tax-report.not-ready' });
      }
      return ok(
        await taxExport(this.deps, context, {
          period,
          format,
          baseName: 'mondapac-tax',
          sheetName: 'Mondapac tax',
          header: OWN_TAX_HEADER,
          rows: ownTaxExportRows(own, range, currency),
          entry: (after) => OwnTaxReportExported.entry('own-tax', { after }),
        }),
      );
    });
  }
}
