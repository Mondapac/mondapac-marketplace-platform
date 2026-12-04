'use client';

import { ActionMenu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useSalesExport, type ExportSelection } from '../sales/sales-export.tsx';
import { exportColumnIds, type OrderColumn } from './orders-columns.ts';

/** The rows the Bulk action menu acts on: the ticked ones, or, after "Select all", the filter. */
export type BulkSelection = ExportSelection;

/**
 * The Bulk action button of the Orders header. Its action is Export, in two kinds: a CSV or XLSX
 * file with one row per order (the ticked orders or, after "Select all matching", every order the
 * chip, filters and id search match, with the columns shown; the file names no buyer), or one row
 * per seller part (the Shipments file, only for "Select all matching": the parts of the orders the
 * filter shows, its columns fixed). A customer or store name search is not
 * an export filter, so "all matching" stays off while one is typed; ticked rows do not need the
 * filter. There is no bulk status change. The query and the download are in `sales-export.tsx`.
 */
export function OrdersBulk({
  selection,
  exportQuery,
  columns,
  nameSearch,
  empty,
  wholeResult = false,
}: {
  readonly selection: BulkSelection;
  /** The filters of the list as the export route reads them (no paging, no sort). */
  readonly exportQuery: () => string;
  /** The columns the admin chose, in the shown order (the fixed ones are not in it). */
  readonly columns: readonly OrderColumn[];
  /** True while the search box holds a customer or store name, which the export cannot filter by. */
  readonly nameSearch: boolean;
  /** True when the list shows no orders: there is nothing to export. */
  readonly empty: boolean;
  /** Every order of the result is ticked and the result fits one page: as good as all matching. */
  readonly wholeResult?: boolean;
}) {
  const t = useTranslations('orders.bulk');
  const count = selection.allMatching ? (selection.total ?? 0) : selection.ids.length;
  const selected = selection.allMatching || selection.ids.length > 0;
  const blocked = empty || (nameSearch && selection.allMatching);
  const wholeFilter = selection.allMatching || wholeResult;
  const { item, dialog, busy } = useSalesExport({
    path: 'ordering/admin/orders/export',
    fallbackName: 'orders',
    // Ticked rows are named by id and the route ignores the filter then; the relay would refuse
    // a name search as a filter value.
    listQuery: selection.allMatching ? exportQuery() : '',
    columns: exportColumnIds(columns),
    zone: null,
    selection,
    menu: { label: t('export-orders'), description: t('export-orders-help') },
  });
  // One row per seller part: the part ids are not the order ids a ticked row names, so it takes the
  // filter only; its columns are the Shipments export's own, not the list's.
  const parts = useSalesExport({
    path: 'ordering/admin/orders/export',
    fallbackName: 'order-parts',
    listQuery: wholeFilter ? `${exportQuery()}&mode=parts` : '',
    columns: [],
    zone: null,
    // Ticking the whole one-page result names the filter, not the ids.
    selection: wholeFilter ? { ...selection, ids: [], allMatching: true } : selection,
    menu: { label: t('export-parts'), description: t('export-parts-help') },
  });
  return (
    <div className="flex flex-col items-end gap-1">
      <ActionMenu
        label={t('button')}
        title={
          selection.allMatching && selection.total === null
            ? t('all-open')
            : t('selected', { count })
        }
        items={[
          { ...item, disabled: item.disabled === true || blocked },
          {
            ...parts.item,
            id: 'export-parts',
            disabled:
              parts.item.disabled === true ||
              blocked ||
              !wholeFilter ||
              (nameSearch && wholeFilter),
          },
        ]}
        disabled={!selected || busy || parts.busy}
        {...(selected ? {} : { hint: t('none-selected') })}
      />
      {/* A disabled item cannot take focus: the reason is plain text, not only a title. */}
      {nameSearch && selection.allMatching ? (
        <p className="text-sm text-fg-muted">{t('export-name-search')}</p>
      ) : null}
      {dialog}
      {parts.dialog}
    </div>
  );
}
