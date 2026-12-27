import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  checkExportSize,
  type ExportFile,
  type ExportFormat,
  type ExportTooLarge,
} from '../../../../platform/list-export';
import {
  REPORTING_TAX_REPORT_EXPORT,
  REPORTING_TAX_REPORT_SELLERS_VIEW,
  REPORTING_TAX_REPORT_VIEW,
} from '../../contracts/permissions';
import { SellerTaxReportExported } from '../../domain/audit';
import { SELLER_TAX_HEADER, sellerTaxCells } from '../../domain/seller-tax-list';
import {
  selectSellerTax,
  withSellerNames,
  type SellerTaxListDependencies,
  type SellerTaxSelection,
} from '../seller-tax-list-flow';
import {
  taxExport,
  type TaxExportDependencies,
  type TaxExportFailure,
} from '../tax-report-export-flow';
import { taxReportRead } from '../tax-report-flow';

export interface ExportSellerTaxInput extends SellerTaxSelection {
  readonly format: ExportFormat;
  /** The ticked rows; null: every row of the filter. */
  readonly ids: readonly string[] | null;
}

/**
 * `reporting.export-seller-tax` (tax section PR 2.3): the rows of `reporting.list-seller-tax` as a CSV or
 * XLSX file, under its keys and `reporting.tax-report.export`. Audited.
 */
export class ExportSellerTax extends UseCase<
  ExportSellerTaxInput,
  ExportFile,
  TaxExportFailure | ExportTooLarge
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-seller-tax',
    rule: {
      kind: 'permissions',
      allOf: [
        REPORTING_TAX_REPORT_VIEW.key,
        REPORTING_TAX_REPORT_SELLERS_VIEW.key,
        REPORTING_TAX_REPORT_EXPORT.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerTaxListDependencies & TaxExportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { format, ids, ...selection }: ExportSellerTaxInput,
  ): Promise<Result<ExportFile, TaxExportFailure | ExportTooLarge>> {
    return taxReportRead(context, 'seller-tax-export', async () => {
      const selected = await selectSellerTax(this.deps, context, selection);
      if (!selected.ok) return selected;
      const { period, currency, history } = selected.value;
      if (history !== 'complete') return err({ code: 'tax-report.not-ready' });
      const asked = ids === null ? null : new Set(ids);
      const rows = selected.value.rows.filter(({ id }) => asked?.has(id) ?? true);
      const fits = checkExportSize(rows.length, rows.length);
      if (!fits.ok) return fits;
      const named = await withSellerNames(this.deps, context, rows);
      return ok(
        await taxExport(this.deps, context, {
          period,
          format,
          baseName: 'seller-tax',
          sheetName: 'Sellers tax',
          header: SELLER_TAX_HEADER,
          rows: named.map((row) => sellerTaxCells(row, period.range, currency)),
          entry: (after) =>
            SellerTaxReportExported.entry('seller-tax', {
              after: { ...after, selection: ids === null ? 'filter' : 'chosen-rows' },
            }),
        }),
      );
    });
  }
}
