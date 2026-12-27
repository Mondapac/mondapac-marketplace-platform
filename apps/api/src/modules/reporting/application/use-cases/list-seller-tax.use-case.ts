import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  listPage,
  pageWindow,
  type ListPage,
  type ListQuery,
} from '../../../../platform/list-query';
import {
  REPORTING_TAX_REPORT_SELLERS_VIEW,
  REPORTING_TAX_REPORT_VIEW,
} from '../../contracts/permissions';
import type { SellerTaxListRow, SellerTaxSort } from '../../domain/seller-tax-list';
import {
  selectSellerTax,
  withSellerNames,
  type SelectedSellerTax,
  type SellerTaxListDependencies,
  type SellerTaxSelection,
} from '../seller-tax-list-flow';
import { taxReportRead, type TaxReportFailure } from '../tax-report-flow';

export interface ListSellerTaxInput extends SellerTaxSelection {
  readonly query: ListQuery<SellerTaxSort>;
}

export interface SellerTaxPage extends Omit<SelectedSellerTax, 'rows'> {
  readonly page: ListPage<SellerTaxListRow>;
}

/**
 * `reporting.list-seller-tax` (tax section PR 2.3): the tax of each seller in a period, page by page.
 * Keys `reporting.tax-report.view` and `reporting.tax-report-sellers.view`; a platform admin acting
 * as themselves.
 */
export class ListSellerTax extends UseCase<ListSellerTaxInput, SellerTaxPage, TaxReportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.list-seller-tax',
    rule: {
      kind: 'permissions',
      allOf: [REPORTING_TAX_REPORT_VIEW.key, REPORTING_TAX_REPORT_SELLERS_VIEW.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerTaxListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { query, ...selection }: ListSellerTaxInput,
  ): Promise<Result<SellerTaxPage, TaxReportFailure>> {
    return taxReportRead(context, 'seller-tax', async () => {
      const selected = await selectSellerTax(this.deps, context, selection);
      if (!selected.ok) return selected;
      const { rows, ...about } = selected.value;
      const { offset, limit } = pageWindow(query);
      const shown = await withSellerNames(this.deps, context, rows.slice(offset, offset + limit));
      return ok({ ...about, page: listPage(shown, query, rows.length) });
    });
  }
}
