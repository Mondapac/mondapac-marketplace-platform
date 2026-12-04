import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  listDeliveryCosts,
  type AdminDeliveryCostListDependencies,
} from '../admin-delivery-cost-list-flow';
import { DELIVERY_COST_EXPORT_COLUMNS } from '../sales-list-export-columns';
import {
  exportLabels,
  pageOf,
  SALES_EXPORT_RULE,
  salesListExport,
  type SalesExportDependencies,
  type SalesExportFailure,
} from '../sales-list-export';

/** The list's own filter keys (no paging or sort keys). */
const DELIVERY_COST_FILTER_KEYS = new Set([
  'tab',
  'q',
  'search',
  'deliveryMethod',
  'fleet',
  'sellerId',
  'paidFrom',
  'paidTo',
]);

/**
 * `ordering.admin-export-delivery-costs`: the Delivery costs list as a file
 * (`delivery-costs-<day>.csv|xlsx`), the selected seller orders (`ids`) or every row of the
 * filter, at most 10,000, newest payment first.
 */
export class AdminExportDeliveryCosts extends UseCase<unknown, ExportFile, SalesExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-export-delivery-costs',
    rule: SALES_EXPORT_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDeliveryCostListDependencies & SalesExportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<ExportFile, SalesExportFailure>> {
    const names = exportLabels(this.deps.labels);
    const deps = { ...this.deps, labels: names.labels };
    return salesListExport(deps, context, input, {
      name: 'delivery-costs',
      sheetName: 'Delivery costs',
      filterKeys: DELIVERY_COST_FILTER_KEYS,
      columns: DELIVERY_COST_EXPORT_COLUMNS,
      lookupFailed: names.failed,
      read: async (query, scope) => {
        const page = await listDeliveryCosts(deps, context, query, scope);
        return page.ok ? { ok: true, value: pageOf(page.value) } : page;
      },
    });
  }
}
