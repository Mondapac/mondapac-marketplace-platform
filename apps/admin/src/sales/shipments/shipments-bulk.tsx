'use client';

import { ActionMenu } from '@mondapac/ui';
import type { ListPagingMode } from '../cursor-paging.ts';
import { useSalesExport, type ExportSelection } from '../sales-export.tsx';
import { exportColumnIds, type OptionalColumn } from './shipments-columns.ts';
import { queryString } from './shipments-query.ts';
import { useListWords } from './shipments-t.ts';
import type { Query, Scope } from './shipments-types.ts';

/** The rows the Bulk action menu acts on: the ticked ones, or, after "Select all", the filter. */
export type BulkSelection = ExportSelection;

/**
 * The Bulk action button of the Shipments header. These lists are read only, so the one bulk
 * action is Export (Reza's spec 0.8): a CSV or XLSX file of the ticked rows or, after "Select all
 * matching", of every row the filter matches, with the columns shown, in the order shown. The
 * button is disabled until a row is selected. The query and the download are in `sales-export.tsx`.
 */
export function ShipmentsBulk({
  scope = 'courier',
  selection,
  query,
  paging,
  zone,
  columns,
}: {
  readonly scope?: Scope;
  readonly selection: BulkSelection;
  /** The list's own query: the tab, search, filters (the export sends the same keys). */
  readonly query: Query;
  readonly paging: ListPagingMode;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  /** The columns the admin chose, in the shown order (the fixed ones are not in it). */
  readonly columns: readonly OptionalColumn[];
}) {
  const words = useListWords(scope);
  const t = (key: string, values?: Record<string, string | number>) => words(`bulk.${key}`, values);
  const count = selection.allMatching ? (selection.total ?? 0) : selection.ids.length;
  const selected = selection.allMatching || selection.ids.length > 0;
  const { item, dialog, busy } = useSalesExport({
    path: 'ordering/admin/shipments/export',
    fallbackName: scope === 'pickups' ? 'pickups' : 'shipments',
    listQuery: queryString(query, { paging, zone, now: new Date() }),
    columns: exportColumnIds(columns),
    zone,
    selection,
  });
  return (
    <>
      <ActionMenu
        label={t('button')}
        title={
          selection.allMatching && selection.total === null
            ? t('all-open')
            : t('selected', { count })
        }
        items={[item]}
        disabled={!selected || busy}
      />
      {dialog}
    </>
  );
}
