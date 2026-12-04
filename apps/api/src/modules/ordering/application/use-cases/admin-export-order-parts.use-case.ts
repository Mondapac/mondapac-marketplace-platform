import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { listShipments, type AdminShipmentListDependencies } from '../admin-shipment-list-flow';
import { parseOrderListFilter } from '../read-flow';
import { SHIPMENT_EXPORT_COLUMNS } from '../sales-list-export-columns';
import {
  exportLabels,
  pageOf,
  SALES_EXPORT_RULE,
  salesListExport,
  type SalesExportDependencies,
  type SalesExportFailure,
} from '../sales-list-export';

/**
 * The Orders list's own filter keys (the same as the order export; no paging or sort keys).
 * `q` and `search` narrow the parts themselves, as they do on the Shipments list; every other key
 * narrows the ORDERS first, with the Orders list's rules (stage, `sellerId`, ... met by one part).
 */
const FILTER_KEYS = new Set([
  'status',
  'q',
  'search',
  'paymentState',
  'fulfilment',
  'stage',
  'deliveryMethod',
  'attention',
  'cancelKind',
  'sellerId',
  'paidFrom',
  'paidTo',
  'shippedFrom',
  'shippedTo',
  'from',
  'to',
]);

/** The keys the Shipments list reads from the same query (everything else is the Orders'). */
const PART_KEYS = [
  'q',
  'search',
  'deliveryMethod',
  'attention',
  'cancelKind',
  'sellerId',
  'paidFrom',
  'paidTo',
  'shippedFrom',
  'shippedTo',
] as const;

/**
 * `ordering.admin-export-order-parts`: the Orders list as a file with one row per seller part
 * (`mode=parts`), the columns of the Shipments export: the seller parts of the orders the Orders
 * list shows for the same filter (the Shipments rows of those orders, narrowed by the part
 * filters), at most 10,000, newest payment first. The orders themselves leave through
 * `ordering.admin-export-orders` (`mode=orders`, the default).
 */
export class AdminExportOrderParts extends UseCase<unknown, ExportFile, SalesExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-export-order-parts',
    rule: SALES_EXPORT_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminShipmentListDependencies & SalesExportDependencies,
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
      name: 'order-parts',
      sheetName: 'Order parts',
      filterKeys: FILTER_KEYS,
      columns: SHIPMENT_EXPORT_COLUMNS,
      lookupFailed: names.failed,
      read: async (query, scope) => {
        // The Orders list's own filter, checked, without free text and without paging.
        const orders = parseOrderListFilter(
          Object.fromEntries(
            Object.entries(query).filter(
              ([key]) => FILTER_KEYS.has(key) && key !== 'q' && key !== 'search',
            ),
          ),
        );
        if (!orders.ok) return orders;
        const pick = (keys: readonly string[]) =>
          Object.fromEntries(keys.flatMap((key) => (key in query ? [[key, query[key]]] : [])));
        const own = pick(PART_KEYS);
        const paging = pick(['page', 'pageSize', 'limit', 'cursor']);
        const page = await listShipments(
          deps,
          context,
          { ...own, ...paging, orderFilter: orders.value },
          scope,
        );
        return page.ok ? { ok: true, value: pageOf(page.value) } : page;
      },
    });
  }
}
